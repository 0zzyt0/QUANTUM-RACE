//! Twitch alerts for the OBS `alerts` page (SQP-036).
//!
//! Presentation only: nothing here reads or writes the economy. The EventSub
//! host calls [`AlertPublisher::committed`] once per newly committed receipt,
//! so an event Twitch delivers twice (or again after a reconnect) is alerted
//! once. Only display names leave the host: no user IDs, no chat or resub
//! text, and no QC amounts while earning from these events is paused.

use serde::{Deserialize, Serialize};
use serde_json::json;
use suit_core::{Error, ErrorCode, Ingress, Millis, Result};
use suit_overlay::{
    AlertSoundError, AlertSoundStore, MAX_ALERT_SOUND_BYTES, OverlayHub, StoredAlertSound, View,
};
use suit_twitch::Tier;
use suit_twitch::eventsub::Event;

/// An event delivered this long after Twitch sent it is recorded but not
/// alerted: a late popup would describe something long past.
pub const STALE_AFTER_MS: Millis = 120_000;

/// The kinds `apps/suit-overlay` shows, each with its own sound.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AlertKind {
    Follow,
    Sub,
    Resub,
    GiftSub,
    Bits,
    Raid,
}

/// One `AlertEventItem` of `apps/suit-overlay/src/protocol.ts`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AlertItem {
    /// Unique per alert; the page deduplicates on it.
    pub id: String,
    pub kind: AlertKind,
    /// `None` for anonymous gifts and cheers.
    pub display_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub amount: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tier: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub months: Option<u32>,
    /// A rehearsal from the app: the page tags it TEST / ENSAYO.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub test: bool,
}

fn tier(t: Tier) -> u8 {
    match t {
        Tier::One => 1,
        Tier::Two => 2,
        Tier::Three => 3,
    }
}

/// The alert for a committed EventSub event, or `None` when it is not
/// alerted: subscription ends, the per-recipient subscribe of a gift bundle
/// (the bundle's own alert covers it), hype trains, stream notices and
/// anything delivered later than [`STALE_AFTER_MS`].
pub fn from_event(event: &Ingress<Event>) -> Option<AlertItem> {
    if event.received_at.saturating_sub(event.sent_at) > STALE_AFTER_MS {
        return None;
    }
    let item = |kind, display_name: Option<&str>| AlertItem {
        id: format!("alert:{}", event.event_id),
        kind,
        display_name: display_name.map(str::to_owned),
        amount: None,
        tier: None,
        months: None,
        test: false,
    };
    Some(match &event.payload {
        Event::Follow { user, .. } => item(AlertKind::Follow, Some(&user.display_name)),
        Event::Subscribe {
            user,
            tier: t,
            is_gift: false,
        } => AlertItem {
            tier: Some(tier(*t)),
            ..item(AlertKind::Sub, Some(&user.display_name))
        },
        Event::Resub {
            user,
            tier: t,
            cumulative_months,
        } => AlertItem {
            tier: Some(tier(*t)),
            months: Some(*cumulative_months),
            ..item(AlertKind::Resub, Some(&user.display_name))
        },
        Event::Gift {
            giver,
            tier: t,
            count,
        } => AlertItem {
            amount: Some(*count),
            tier: Some(tier(*t)),
            ..item(
                AlertKind::GiftSub,
                giver.as_ref().map(|u| u.display_name.as_str()),
            )
        },
        Event::Cheer { sender, bits } => AlertItem {
            amount: Some(*bits),
            ..item(
                AlertKind::Bits,
                sender.as_ref().map(|u| u.display_name.as_str()),
            )
        },
        Event::Raid { from, viewers } => AlertItem {
            amount: Some(*viewers),
            ..item(AlertKind::Raid, Some(&from.display_name))
        },
        Event::Subscribe { is_gift: true, .. }
        | Event::End { .. }
        | Event::HypeTrain { .. }
        | Event::StreamOnline { .. }
        | Event::StreamOffline => return None,
    })
}

/// A rehearsal alert from the app, with made-up names, tagged as a test.
pub fn rehearsal(kind: AlertKind) -> AlertItem {
    let (name, amount, tier, months) = match kind {
        AlertKind::Follow => ("Valkiria_01", None, None, None),
        AlertKind::Sub => ("Orion_K", None, Some(1), None),
        AlertKind::Resub => ("Nebula_Rex", None, Some(1), Some(12)),
        AlertKind::GiftSub => ("Cometa_Ace", Some(5), Some(1), None),
        AlertKind::Bits => ("Espectro_7", Some(500), None, None),
        AlertKind::Raid => ("Kestrel_9", Some(42), None, None),
    };
    AlertItem {
        id: format!("rehearsal:{}", uuid::Uuid::new_v4()),
        kind,
        display_name: Some(name.to_owned()),
        amount,
        tier,
        months,
        test: true,
    }
}

/// The streamer's custom sounds, as the app sees them.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AlertSoundsStatus {
    /// Kinds without an entry play their built-in sound.
    pub sounds: Vec<StoredAlertSound>,
    pub max_bytes: usize,
}

pub fn sounds_status(store: &AlertSoundStore) -> AlertSoundsStatus {
    AlertSoundsStatus {
        sounds: store.list(),
        max_bytes: MAX_ALERT_SOUND_BYTES,
    }
}

/// Tells the alerts page which kinds have a custom sound, and its version:
/// `{items: [], sounds: {raid: "<version>", …}}`. Sent as the snapshot, so a
/// page that connects later learns it too.
pub fn publish_sounds(hub: &OverlayHub, store: &AlertSoundStore) {
    let sounds: serde_json::Map<String, serde_json::Value> = store
        .list()
        .into_iter()
        .map(|s| (s.kind.to_owned(), json!(s.version)))
        .collect();
    hub.publish_snapshot(View::Alerts, json!({ "items": [], "sounds": sounds }));
}

/// Stores the streamer's file for `kind` (format from its bytes) and tells
/// the page.
pub fn set_sound(
    hub: &OverlayHub,
    store: &AlertSoundStore,
    kind: &str,
    bytes: &[u8],
) -> Result<AlertSoundsStatus> {
    store.set(kind, bytes).map_err(sound_error)?;
    publish_sounds(hub, store);
    Ok(sounds_status(store))
}

/// Back to the built-in sound for `kind`.
pub fn clear_sound(
    hub: &OverlayHub,
    store: &AlertSoundStore,
    kind: &str,
) -> Result<AlertSoundsStatus> {
    store.clear(kind).map_err(sound_error)?;
    publish_sounds(hub, store);
    Ok(sounds_status(store))
}

/// `INVALID_ARGUMENT` with `details.alertSound` for what the streamer can
/// fix; the file system error itself (with its path) is only logged.
fn sound_error(e: AlertSoundError) -> Error {
    let reason = match e {
        AlertSoundError::UnknownKind => "UNKNOWN_KIND",
        AlertSoundError::TooLarge => "TOO_LARGE",
        AlertSoundError::UnsupportedFormat => "UNSUPPORTED_FORMAT",
        AlertSoundError::Io(e) => {
            tracing::warn!(error = %e, "alert sound not stored");
            return Error::internal("the sound could not be stored");
        }
    };
    Error::new(ErrorCode::InvalidArgument, "alert sound refused")
        .with_details(json!({ "alertSound": reason }))
}

/// Sends alerts to the overlay hub. Cheap to clone.
#[derive(Clone, Default)]
pub struct AlertPublisher {
    hub: Option<OverlayHub>,
}

impl AlertPublisher {
    pub fn new(hub: OverlayHub) -> Self {
        Self { hub: Some(hub) }
    }

    /// Publishes one alert as an event whose cue is the alert's id: a page
    /// that reconnects gets no replay.
    pub fn publish(&self, item: &AlertItem) {
        // SQP-072: every alert that reaches the OBS alerts page.
        tracing::info!(
            target: "suit::alerts",
            kind = ?item.kind,
            name = item.display_name.as_deref().unwrap_or("anonymous"),
            amount = item.amount.unwrap_or_default(),
            tier = item.tier.unwrap_or_default(),
            test = item.test,
            delivered = self.hub.is_some(),
            "alert fired"
        );
        if let Some(hub) = &self.hub {
            hub.publish_event(
                View::Alerts,
                json!({ "items": [item] }),
                Some(item.id.clone()),
            );
        }
    }

    /// The EventSub hook: alerts a newly committed event when it is one.
    pub fn committed(&self, event: &Ingress<Event>) {
        if let Some(item) = from_event(event) {
            self.publish(&item);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use suit_twitch::User;

    fn user(name: &str) -> User {
        User {
            id: format!("id-{name}"),
            login: name.to_lowercase(),
            display_name: name.to_owned(),
        }
    }

    fn ingress(payload: Event) -> Ingress<Event> {
        Ingress {
            event_id: "evt-1".into(),
            kind: "test".into(),
            twitch_user_id: Some("id-x".into()),
            sent_at: 1_000,
            received_at: 1_500,
            payload,
        }
    }

    fn wire(e: Event) -> Option<serde_json::Value> {
        from_event(&ingress(e)).map(|i| serde_json::to_value(i).unwrap())
    }

    #[test]
    fn every_alerted_kind_maps_to_the_overlay_shape() {
        assert_eq!(
            wire(Event::Follow {
                user: user("Ana"),
                followed_at: 0
            }),
            Some(json!({"id": "alert:evt-1", "kind": "follow", "displayName": "Ana"}))
        );
        assert_eq!(
            wire(Event::Subscribe {
                user: user("Ana"),
                tier: Tier::Two,
                is_gift: false
            }),
            Some(json!({"id": "alert:evt-1", "kind": "sub", "displayName": "Ana", "tier": 2}))
        );
        assert_eq!(
            wire(Event::Resub {
                user: user("Ana"),
                tier: Tier::One,
                cumulative_months: 7
            }),
            Some(json!({
                "id": "alert:evt-1", "kind": "resub", "displayName": "Ana", "tier": 1, "months": 7
            }))
        );
        assert_eq!(
            wire(Event::Gift {
                giver: Some(user("Ana")),
                tier: Tier::Three,
                count: 5
            }),
            Some(json!({
                "id": "alert:evt-1", "kind": "gift_sub", "displayName": "Ana", "amount": 5, "tier": 3
            }))
        );
        assert_eq!(
            wire(Event::Cheer {
                sender: Some(user("Ana")),
                bits: 300
            }),
            Some(json!({"id": "alert:evt-1", "kind": "bits", "displayName": "Ana", "amount": 300}))
        );
        assert_eq!(
            wire(Event::Raid {
                from: user("Ana"),
                viewers: 42
            }),
            Some(json!({"id": "alert:evt-1", "kind": "raid", "displayName": "Ana", "amount": 42}))
        );
    }

    #[test]
    fn anonymous_gifts_and_cheers_carry_no_name() {
        let gift = wire(Event::Gift {
            giver: None,
            tier: Tier::One,
            count: 1,
        })
        .unwrap();
        assert_eq!(gift["displayName"], serde_json::Value::Null);
        let cheer = wire(Event::Cheer {
            sender: None,
            bits: 100,
        })
        .unwrap();
        assert_eq!(cheer["displayName"], serde_json::Value::Null);
    }

    #[test]
    fn no_private_ids_ever_reach_the_page() {
        let text = serde_json::to_string(&from_event(&ingress(Event::Follow {
            user: user("Ana"),
            followed_at: 0,
        })))
        .unwrap();
        assert!(
            !text.contains("id-Ana") && !text.contains("\"ana\""),
            "{text}"
        );
    }

    #[test]
    fn some_events_are_never_alerted() {
        for e in [
            Event::Subscribe {
                user: user("Ana"),
                tier: Tier::One,
                is_gift: true,
            },
            Event::End {
                user: user("Ana"),
                tier: Tier::One,
            },
            Event::StreamOffline,
            Event::StreamOnline {
                id: "s".into(),
                started_at: 0,
            },
        ] {
            assert_eq!(wire(e), None);
        }
    }

    #[test]
    fn a_late_delivery_is_not_alerted() {
        let mut e = ingress(Event::Follow {
            user: user("Ana"),
            followed_at: 0,
        });
        e.received_at = e.sent_at + STALE_AFTER_MS;
        assert!(
            from_event(&e).is_some(),
            "exactly at the limit still alerts"
        );
        e.received_at += 1;
        assert!(from_event(&e).is_none());
    }

    #[tokio::test]
    async fn committed_alerts_reach_the_hub_with_their_cue() {
        let hub = OverlayHub::new();
        let (_, mut rx) = hub.subscribe(View::Alerts);
        let alerts = AlertPublisher::new(hub);
        alerts.committed(&ingress(Event::End {
            user: user("Ana"),
            tier: Tier::One,
        }));
        alerts.committed(&ingress(Event::Raid {
            from: user("Ana"),
            viewers: 3,
        }));
        let env = rx.try_recv().unwrap();
        assert_eq!(env.cue.as_deref(), Some("alert:evt-1"));
        assert_eq!(env.payload["items"][0]["kind"], "raid");
        assert!(rx.try_recv().is_err(), "the subscription end sent nothing");
    }

    #[test]
    fn custom_sounds_reach_the_page_snapshot_and_bad_files_are_explained() {
        let dir = tempfile::tempdir().unwrap();
        let hub = OverlayHub::new();
        let store = AlertSoundStore::new(dir.path().join("alert-sounds"));
        publish_sounds(&hub, &store);
        let (snap, _) = hub.subscribe(View::Alerts);
        assert_eq!(snap.unwrap().payload, json!({"items": [], "sounds": {}}));

        let mut ogg = b"OggS".to_vec();
        ogg.resize(256, 7);
        let status = set_sound(&hub, &store, "bits", &ogg).unwrap();
        assert_eq!(status.sounds.len(), 1);
        assert_eq!(status.max_bytes, MAX_ALERT_SOUND_BYTES);
        let version = status.sounds[0].version.clone();
        let (snap, _) = hub.subscribe(View::Alerts);
        assert_eq!(snap.unwrap().payload["sounds"], json!({ "bits": version }));

        let e = set_sound(
            &hub,
            &store,
            "bits",
            b"plain text, not audio at all, really not",
        )
        .unwrap_err();
        assert_eq!(e.details, Some(json!({"alertSound": "UNSUPPORTED_FORMAT"})));
        let e = clear_sound(&hub, &store, "hype").unwrap_err();
        assert_eq!(e.details, Some(json!({"alertSound": "UNKNOWN_KIND"})));

        assert!(clear_sound(&hub, &store, "bits").unwrap().sounds.is_empty());
        let (snap, _) = hub.subscribe(View::Alerts);
        assert_eq!(snap.unwrap().payload["sounds"], json!({}));
    }

    #[test]
    fn rehearsals_are_tagged_and_unique() {
        let a = rehearsal(AlertKind::Resub);
        let b = rehearsal(AlertKind::Resub);
        assert_ne!(a.id, b.id);
        let v = serde_json::to_value(&a).unwrap();
        assert_eq!(v["test"], true);
        assert_eq!(v["kind"], "resub");
        assert_eq!(v["months"], 12);
        let real = serde_json::to_value(
            from_event(&ingress(Event::Raid {
                from: user("Ana"),
                viewers: 1,
            }))
            .unwrap(),
        )
        .unwrap();
        assert!(real.get("test").is_none());
    }
}
