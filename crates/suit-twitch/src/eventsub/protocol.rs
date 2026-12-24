use super::{Event, Phase};
use crate::{
    User,
    membership::{invalid_reason, timestamp},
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

/// Adds static, secret-free fields to an integrity error. An error without a
/// reason (a bare `invalid()` from a shared helper such as `timestamp`) gets
/// `reason`; one that already names its invariant keeps it (SQP-080).
fn tagged(e: Error, reason: &'static str, extra: Value) -> Error {
    let mut e = if e.details.is_none() && e.code == ErrorCode::IntegrityError && !reason.is_empty()
    {
        invalid_reason(reason)
    } else {
        e
    };
    if let (Some(d), Value::Object(extra)) =
        (e.details.as_mut().and_then(Value::as_object_mut), extra)
    {
        for (k, v) in extra {
            d.entry(k).or_insert(v);
        }
    }
    e
}

fn tag<T>(r: Result<T>, reason: &'static str, extra: Value) -> Result<T> {
    r.map_err(|e| tagged(e, reason, extra))
}

/// A missing or malformed field of a notification's `event` object. Only the
/// static key name is reported, never its value.
fn field(key: &'static str) -> Error {
    tagged(
        invalid_reason("eventsub_event_field"),
        "",
        json!({ "field": key }),
    )
}

pub(super) fn opaque(v: &Value) -> Result<&str> {
    v.as_str()
        .filter(|s| {
            (1..=128).contains(&s.len())
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
        })
        .ok_or_else(|| invalid_reason("eventsub_opaque_id"))
}

pub(super) fn envelope(raw: &str, now: Millis) -> Result<Value> {
    let v: Value = serde_json::from_str(raw).map_err(|_| invalid_reason("eventsub_json"))?;
    let m = &v["metadata"];
    tag(opaque(&m["message_id"]), "", json!({"field": "message_id"}))?;
    let sent = tag(
        timestamp(
            m["message_timestamp"]
                .as_str()
                .ok_or_else(|| invalid_reason("eventsub_message_timestamp"))?,
        ),
        "eventsub_message_timestamp",
        json!({}),
    )?;
    // Age only (a clock-skew diagnostic), never the timestamp itself.
    if !(-30_000..=600_000).contains(&(now - sent)) {
        return Err(tagged(
            invalid_reason("eventsub_message_age"),
            "",
            json!({ "ageMs": now - sent }),
        ));
    }
    if !v["payload"].is_object() {
        return Err(invalid_reason("eventsub_payload"));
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
    let id = tag(opaque(&s["id"]), "", json!({"field": "subscription.id"}))?;
    let kind = *ids
        .get(id)
        .ok_or_else(|| invalid_reason("eventsub_unknown_subscription"))?;
    let (_, version) = TOPICS
        .iter()
        .find(|(k, _)| *k == kind)
        .ok_or_else(|| invalid_reason("eventsub_unknown_topic"))?;
    let at = || json!({ "kind": kind });
    if m["message_type"] == "revocation" {
        return Err(Error::new(
            ErrorCode::InvalidStateTransition,
            "Twitch subscription revoked",
        ));
    }
    if m["message_type"] != "notification" {
        return Err(tagged(invalid_reason("eventsub_message_type"), "", at()));
    }
    if m["subscription_type"] != kind || m["subscription_version"] != *version {
        return Err(tagged(invalid_reason("eventsub_metadata_topic"), "", at()));
    }
    tag(
        check_subscription(s, &subscription(kind, version, channel, session)),
        "",
        at(),
    )?;
    let payload = tag(
        decode(kind, channel, &v["payload"]["event"]),
        "eventsub_event",
        at(),
    )?;
    let sent_at = tag(
        timestamp(
            m["message_timestamp"]
                .as_str()
                .ok_or_else(|| invalid_reason("eventsub_message_timestamp"))?,
        ),
        "eventsub_message_timestamp",
        at(),
    )?;
    if let Event::StreamOnline { started_at, .. } = &payload
        && *started_at > sent_at.min(now)
    {
        // How far ahead `started_at` is (clock skew), never the timestamps.
        return Err(tagged(
            invalid_reason("eventsub_online_started_in_future"),
            "",
            json!({ "kind": kind, "aheadMs": *started_at - sent_at.min(now) }),
        ));
    }
    Ok(Ingress {
        event_id: tag(opaque(&m["message_id"]), "", json!({"field": "message_id"}))?.into(),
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
        return Err(invalid_reason("eventsub_event_broadcaster"));
    }
    let text = |key: &'static str| e[key].as_str().ok_or_else(|| field(key));
    let date = |key: &'static str| timestamp(text(key)?).map_err(|_| field(key));
    let positive = |key: &'static str| {
        e[key]
            .as_u64()
            .and_then(|v| u32::try_from(v).ok())
            .filter(|v| *v > 0)
            .ok_or_else(|| field(key))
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
        if e["is_anonymous"]
            .as_bool()
            .ok_or_else(|| field("is_anonymous"))?
        {
            Ok(None)
        } else {
            user().map(Some)
        }
    };
    let tier = || serde_json::from_value(e["tier"].clone()).map_err(|_| field("tier"));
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
            is_gift: e["is_gift"].as_bool().ok_or_else(|| field("is_gift"))?,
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
                return Err(invalid_reason("eventsub_hype_train_window"));
            }
            Event::HypeTrain {
                phase,
                id: opaque(&e["id"]).map_err(|_| field("id"))?.into(),
                level: positive("level")?,
                total: positive("total")?,
                started_at,
                until,
            }
        }
        // `stream.online` with a type other than `live` or a bad stream id.
        _ => return Err(invalid_reason("eventsub_event_shape")),
    })
}
