use super::{Event, Phase};
use crate::{
    User,
    membership::{invalid, invalid_reason, timestamp},
};
use serde_json::{Value, json};
use std::collections::HashMap;
use suit_core::{Error, ErrorCode, Ingress, Millis, Result};

pub(super) const TOPICS: [(&str, &str); 12] = [
    ("channel.follow", "2"),
    ("channel.subscribe", "1"),
    ("channel.subscription.end", "1"),
    ("channel.subscription.message", "1"),
    ("channel.subscription.gift", "1"),
    ("channel.cheer", "1"),
    ("channel.raid", "1"),
    ("channel.hype_train.begin", "2"),
    ("channel.hype_train.progress", "2"),
    ("channel.hype_train.end", "2"),
    ("stream.online", "1"),
    ("stream.offline", "1"),
];

fn condition(kind: &str, channel: &str) -> Value {
    match kind {
        "channel.follow" => json!({"broadcaster_user_id":channel,"moderator_user_id":channel}),
        "channel.raid" => json!({"to_broadcaster_user_id":channel}),
        _ => json!({"broadcaster_user_id":channel}),
    }
}

pub(super) fn subscription(kind: &str, version: &str, channel: &str, session: &str) -> Value {
    json!({"type":kind,"version":version,"condition":condition(kind,channel),
        "transport":{"method":"websocket","session_id":session}})
}

pub(super) fn opaque(v: &Value) -> Result<&str> {
    v.as_str()
        .filter(|s| {
            (1..=128).contains(&s.len())
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
        })
        .ok_or_else(invalid)
}

pub(super) fn envelope(raw: &str, now: Millis) -> Result<Value> {
    let v: Value = serde_json::from_str(raw).map_err(|_| invalid())?;
    let m = &v["metadata"];
    opaque(&m["message_id"])?;
    let sent = timestamp(m["message_timestamp"].as_str().ok_or_else(invalid)?)?;
    if !(-30_000..=600_000).contains(&(now - sent)) || !v["payload"].is_object() {
        return Err(invalid());
    }
    Ok(v)
}

pub(super) type Registry = HashMap<String, &'static str>;

/// Twitch echoes optional unused condition fields as `""` or `null` (for
/// example `channel.raid` subscribed with `{"to_broadcaster_user_id":"<id>"}`
/// comes back with `{"from_broadcaster_user_id":"","to_broadcaster_user_id":"<id>"}`).
/// Every required key must match verbatim; any extra key must be empty/null.
fn condition_matches(actual: &Value, expected: &Value) -> bool {
    let (Some(actual), Some(expected)) = (actual.as_object(), expected.as_object()) else {
        return false;
    };
    if !expected
        .iter()
        .all(|(k, v)| actual.get(k).is_some_and(|got| got == v))
    {
        return false;
    }
    actual.iter().all(|(k, v)| {
        expected.contains_key(k) || v.is_null() || matches!(v, Value::String(s) if s.is_empty())
    })
}

pub(super) fn check_subscription(s: &Value, expected: &Value) -> Result<String> {
    if s["type"] != expected["type"] || s["version"] != expected["version"] {
        return Err(invalid_reason("eventsub_type_version"));
    }
    if s["status"] != "enabled" {
        return Err(invalid_reason("eventsub_status"));
    }
    if !condition_matches(&s["condition"], &expected["condition"]) {
        return Err(invalid_reason("eventsub_condition"));
    }
    if s["transport"]["method"] != "websocket"
        || s["transport"]["session_id"] != expected["transport"]["session_id"]
    {
        return Err(invalid_reason("eventsub_transport"));
    }
    Ok(opaque(&s["id"])
        .map_err(|_| invalid_reason("eventsub_id"))?
        .into())
}

pub(super) fn notification(
    v: &Value,
    channel: &str,
    session: &str,
    ids: &Registry,
    now: Millis,
) -> Result<Ingress<Event>> {
    let m = &v["metadata"];
    let s = &v["payload"]["subscription"];
    let kind = *ids.get(opaque(&s["id"])?).ok_or_else(invalid)?;
    let (_, version) = TOPICS
        .iter()
        .find(|(k, _)| *k == kind)
        .ok_or_else(invalid)?;
    if m["message_type"] == "revocation" {
        return Err(Error::new(
            ErrorCode::InvalidStateTransition,
            "Twitch subscription revoked",
        ));
    }
    if m["message_type"] != "notification"
        || m["subscription_type"] != kind
        || m["subscription_version"] != *version
    {
        return Err(invalid());
    }
    check_subscription(s, &subscription(kind, version, channel, session))?;
    let payload = decode(kind, channel, &v["payload"]["event"])?;
    let sent_at = timestamp(m["message_timestamp"].as_str().ok_or_else(invalid)?)?;
    if let Event::StreamOnline { started_at, .. } = &payload
        && *started_at > sent_at.min(now)
    {
        return Err(invalid());
    }
    Ok(Ingress {
        event_id: opaque(&m["message_id"])?.into(),
        kind: kind.into(),
        twitch_user_id: payload.user().map(|u| u.id.clone()),
        sent_at,
        received_at: now,
        payload,
    })
}

fn decode(kind: &str, channel: &str, e: &Value) -> Result<Event> {
    let target = if kind == "channel.raid" {
        "to_broadcaster_user_id"
    } else {
        "broadcaster_user_id"
    };
    if e[target] != channel {
        return Err(invalid());
    }
    let text = |key: &str| e[key].as_str().ok_or_else(invalid);
    let date = |key| timestamp(text(key)?);
    let positive = |key: &str| {
        e[key]
            .as_u64()
            .and_then(|v| u32::try_from(v).ok())
            .filter(|v| *v > 0)
            .ok_or_else(invalid)
    };
    let user = || {
        User {
            id: text("user_id")?.into(),
            login: text("user_login")?.into(),
            display_name: text("user_name")?.into(),
        }
        .checked()
    };
    let sender = || {
        if e["is_anonymous"].as_bool().ok_or_else(invalid)? {
            Ok(None)
        } else {
            user().map(Some)
        }
    };
    let tier = || serde_json::from_value(e["tier"].clone()).map_err(|_| invalid());
    Ok(match kind {
        "stream.online" if e["type"] == "live" && crate::helix::valid_id(text("id")?) => {
            Event::StreamOnline {
                id: text("id")?.into(),
                started_at: date("started_at")?,
            }
        }
        "stream.offline" => Event::StreamOffline,
        "channel.follow" => Event::Follow {
            user: user()?,
            followed_at: date("followed_at")?,
        },
        "channel.subscribe" => Event::Subscribe {
            user: user()?,
            tier: tier()?,
            is_gift: e["is_gift"].as_bool().ok_or_else(invalid)?,
        },
        "channel.subscription.end" => Event::End {
            user: user()?,
            tier: tier()?,
        },
        "channel.subscription.message" => Event::Resub {
            user: user()?,
            tier: tier()?,
            cumulative_months: positive("cumulative_months")?,
        },
        "channel.subscription.gift" => Event::Gift {
            giver: sender()?,
            tier: tier()?,
            count: positive("total")?,
        },
        "channel.cheer" => Event::Cheer {
            sender: sender()?,
            bits: positive("bits")?,
        },
        "channel.raid" => Event::Raid {
            from: User {
                id: text("from_broadcaster_user_id")?.into(),
                login: text("from_broadcaster_user_login")?.into(),
                display_name: text("from_broadcaster_user_name")?.into(),
            }
            .checked()?,
            viewers: positive("viewers")?,
        },
        "channel.hype_train.begin" | "channel.hype_train.progress" | "channel.hype_train.end" => {
            let phase = match kind {
                "channel.hype_train.begin" => Phase::Begin,
                "channel.hype_train.progress" => Phase::Progress,
                _ => Phase::End,
            };
            let started_at = date("started_at")?;
            let until = date(if phase == Phase::End {
                "ended_at"
            } else {
                "expires_at"
            })?;
            if until < started_at {
                return Err(invalid());
            }
            Event::HypeTrain {
                phase,
                id: opaque(&e["id"])?.into(),
                level: positive("level")?,
                total: positive("total")?,
                started_at,
                until,
            }
        }
        _ => return Err(invalid()),
    })
}
