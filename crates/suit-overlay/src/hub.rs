//! The hub: the latest snapshot and the live events of every view.
//!
//! Producers (games, giveaway, alerts…) publish overlay-safe public state;
//! the server fans it out to the connected OBS pages.

use std::sync::{Arc, Mutex};

use serde::Serialize;
use serde_json::Value;
use tokio::sync::broadcast;

use crate::views::View;

/// Events a page may fall behind before it is disconnected and resynced
/// with a fresh snapshot.
pub(crate) const EVENT_BACKLOG: usize = 64;

/// Longest accepted cue id.
const MAX_CUE_LEN: usize = 128;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum EnvelopeKind {
    Snapshot,
    Event,
}

/// The ADR-0023 §8 message, without `serverNow` (stamped at send time so a
/// page's clock offset is never computed from a stale snapshot).
#[derive(Debug, Clone, PartialEq)]
pub struct Envelope {
    pub kind: EnvelopeKind,
    pub view: View,
    /// The view name, or a sub-topic of it such as `race.frame`.
    pub topic: &'static str,
    pub seq: u64,
    pub at: i64,
    pub cue: Option<String>,
    pub payload: Value,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Wire<'a> {
    v: u8,
    #[serde(rename = "type")]
    kind: EnvelopeKind,
    topic: &'static str,
    seq: u64,
    at: i64,
    server_now: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    cue: Option<&'a str>,
    payload: &'a Value,
}

impl Envelope {
    /// The JSON text sent to a page, stamped with `server_now`.
    pub fn to_wire(&self, server_now: i64) -> String {
        serde_json::to_string(&Wire {
            v: 1,
            kind: self.kind,
            topic: self.topic,
            seq: self.seq,
            at: self.at,
            server_now,
            cue: self.cue.as_deref(),
            payload: &self.payload,
        })
        .expect("an envelope always serializes")
    }
}

struct Channel {
    seq: u64,
    snapshot: Option<Arc<Envelope>>,
    tx: broadcast::Sender<Arc<Envelope>>,
    connected: usize,
    visible: usize,
}

/// Live OBS browser-source connection & visibility counts for one view (`SQP-084`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewPresence {
    pub view: View,
    pub connected: usize,
    pub visible: usize,
}

type Clock = Arc<dyn Fn() -> i64 + Send + Sync>;

/// Most recent refused OBS WebSocket auth/origin attempt for a view (`SQP-077`).
/// Never stores keys or query strings — only view name, HTTP status, static
/// reason label, timestamp and count.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OverlayRejection {
    pub view: String,
    pub status: u16,
    pub reason: String,
    pub at_ms: i64,
    pub count: u64,
}

/// Cap on tracked distinct rejected view names so arbitrary query values never
/// grow memory unbounded.
const MAX_REJECTIONS: usize = 16;

/// Shared by producers and the server. Cheap to clone.
#[derive(Clone)]
pub struct OverlayHub {
    channels: Arc<Mutex<Vec<Channel>>>,
    rejections: Arc<Mutex<Vec<OverlayRejection>>>,
    clock: Clock,
}

impl Default for OverlayHub {
    fn default() -> Self {
        Self::new()
    }
}

fn system_now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
        .unwrap_or(0)
}

/// §8 secrecy rule, defense in depth: a giveaway winner is never shown
/// before the draw is committed, whatever a producer sends. The roulette's
/// entrant list (SQP-057) is held back until then too.
fn sanitize(view: View, mut payload: Value) -> Value {
    if view == View::Giveaway
        && let Some(obj) = payload.as_object_mut()
        && obj.get("state").and_then(Value::as_str) != Some("drawn")
    {
        if obj.contains_key("winnerDisplayName") {
            obj.insert("winnerDisplayName".into(), Value::Null);
        }
        obj.remove("entrants");
    }
    payload
}

fn clean_cue(cue: Option<String>) -> Option<String> {
    cue.filter(|c| !c.is_empty() && c.len() <= MAX_CUE_LEN)
}

impl OverlayHub {
    /// A hub on the system clock (Unix milliseconds).
    pub fn new() -> Self {
        Self::with_clock(Arc::new(system_now_ms))
    }

    /// A hub on another clock, such as the app's monotonic clock or a test
    /// clock. `at` and `serverNow` come from it.
    pub fn with_clock(clock: Arc<dyn Fn() -> i64 + Send + Sync>) -> Self {
        let channels = View::ALL
            .iter()
            .map(|_| Channel {
                seq: 0,
                snapshot: None,
                tx: broadcast::channel(EVENT_BACKLOG).0,
                connected: 0,
                visible: 0,
            })
            .collect();
        OverlayHub {
            channels: Arc::new(Mutex::new(channels)),
            rejections: Arc::new(Mutex::new(Vec::new())),
            clock,
        }
    }

    pub fn now(&self) -> i64 {
        (self.clock)()
    }

    fn publish(&self, kind: EnvelopeKind, view: View, payload: Value, cue: Option<String>) -> u64 {
        self.publish_on(kind, view, view.as_str(), payload, cue)
    }

    fn publish_on(
        &self,
        kind: EnvelopeKind,
        view: View,
        topic: &'static str,
        payload: Value,
        cue: Option<String>,
    ) -> u64 {
        let at = self.now();
        let mut channels = self.channels.lock().expect("overlay hub lock poisoned");
        let ch = &mut channels[view.index()];
        ch.seq += 1;
        let env = Arc::new(Envelope {
            kind,
            view,
            topic,
            seq: ch.seq,
            at,
            cue: clean_cue(cue),
            payload: sanitize(view, payload),
        });
        if kind == EnvelopeKind::Snapshot {
            ch.snapshot = Some(env.clone());
        }
        // No subscriber is fine: the snapshot is kept for the next page.
        let _ = ch.tx.send(env);
        ch.seq
    }

    /// Replaces the view's state. Sent to every connected page and to each
    /// page that connects later. Returns the sequence number.
    pub fn publish_snapshot(&self, view: View, payload: Value) -> u64 {
        self.publish(EnvelopeKind::Snapshot, view, payload, None)
    }

    /// Like [`Self::publish_snapshot`] with a cue id (audio/visual). A page
    /// that connects later receives the snapshot but records the cue as
    /// already seen, so it is never replayed.
    pub fn publish_snapshot_with_cue(&self, view: View, payload: Value, cue: String) -> u64 {
        self.publish(EnvelopeKind::Snapshot, view, payload, Some(cue))
    }

    /// A one-off event (an alert, a reveal) for the pages connected now. It
    /// is not kept: a page that connects later does not see it.
    pub fn publish_event(&self, view: View, payload: Value, cue: Option<String>) -> u64 {
        self.publish(EnvelopeKind::Event, view, payload, cue)
    }

    /// Like [`Self::publish_event`] under a sub-topic of the view, such as
    /// `race.frame` or `race.event`. `topic` must start with the view name
    /// and a dot.
    pub fn publish_topic_event(
        &self,
        view: View,
        topic: &'static str,
        payload: Value,
        cue: Option<String>,
    ) -> u64 {
        assert!(
            topic
                .strip_prefix(view.as_str())
                .is_some_and(|rest| rest.starts_with('.') && rest.len() > 1),
            "topic {topic} is not under view {}",
            view.as_str()
        );
        self.publish_on(EnvelopeKind::Event, view, topic, payload, cue)
    }

    /// Forgets a view's snapshot, e.g. on a profile switch. Connected pages
    /// keep what they show until the next snapshot.
    pub fn clear(&self, view: View) {
        let mut channels = self.channels.lock().expect("overlay hub lock poisoned");
        channels[view.index()].snapshot = None;
    }

    /// The current snapshot plus a receiver for everything published after
    /// it, taken under one lock so nothing is lost or duplicated.
    pub fn subscribe(
        &self,
        view: View,
    ) -> (Option<Arc<Envelope>>, broadcast::Receiver<Arc<Envelope>>) {
        let channels = self.channels.lock().expect("overlay hub lock poisoned");
        let ch = &channels[view.index()];
        (ch.snapshot.clone(), ch.tx.subscribe())
    }

    /// Records a refused OBS WebSocket handshake for UI diagnostics (`SQP-077`).
    /// Never stores keys, URLs, or untrusted raw error strings.
    pub fn record_rejection(&self, view: Option<&str>, status: u16, reason: &'static str) {
        let name: String = match view.map(str::trim).filter(|v| !v.is_empty()) {
            Some(v) => v
                .chars()
                .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
                .take(32)
                .collect(),
            None => "unknown".into(),
        };
        let key = if name.is_empty() {
            "unknown".to_string()
        } else {
            name
        };
        let at_ms = self.now();
        let mut list = self.rejections.lock().expect("overlay hub lock poisoned");
        if let Some(existing) = list.iter_mut().find(|r| r.view == key) {
            existing.status = status;
            existing.reason = reason.into();
            existing.at_ms = at_ms;
            existing.count = existing.count.saturating_add(1);
            return;
        }
        if list.len() >= MAX_REJECTIONS
            && let Some((oldest_idx, _)) = list.iter().enumerate().min_by_key(|(_, r)| r.at_ms)
        {
            list.remove(oldest_idx);
        }
        list.push(OverlayRejection {
            view: key,
            status,
            reason: reason.into(),
            at_ms,
            count: 1,
        });
    }

    /// Clears a view's rejection once a valid OBS source connects for it.
    pub fn clear_rejection(&self, view: View) {
        let mut list = self.rejections.lock().expect("overlay hub lock poisoned");
        list.retain(|r| r.view != view.as_str());
    }

    /// Clears all tracked rejections (e.g. after restarting or rotating keys).
    pub fn clear_all_rejections(&self) {
        let mut list = self.rejections.lock().expect("overlay hub lock poisoned");
        list.clear();
    }

    /// Currently active OBS source rejections, newest first.
    pub fn rejected_sources(&self) -> Vec<OverlayRejection> {
        let mut list = self
            .rejections
            .lock()
            .expect("overlay hub lock poisoned")
            .clone();
        list.sort_by(|a, b| b.at_ms.cmp(&a.at_ms).then_with(|| a.view.cmp(&b.view)));
        list
    }

    /// Live connection and visibility counts for one OBS view (`SQP-084`).
    pub fn view_presence(&self, view: View) -> ViewPresence {
        let channels = self.channels.lock().expect("overlay hub lock poisoned");
        let ch = &channels[view.index()];
        ViewPresence {
            view,
            connected: ch.connected,
            visible: ch.visible,
        }
    }

    pub(crate) fn client_connected(&self, view: View) {
        let mut channels = self.channels.lock().expect("overlay hub lock poisoned");
        let ch = &mut channels[view.index()];
        ch.connected = ch.connected.saturating_add(1);
    }

    pub(crate) fn client_set_visible(&self, view: View, was_visible: bool, is_visible: bool) {
        if was_visible == is_visible {
            return;
        }
        let mut channels = self.channels.lock().expect("overlay hub lock poisoned");
        let ch = &mut channels[view.index()];
        if is_visible {
            ch.visible = ch.visible.saturating_add(1);
        } else {
            ch.visible = ch.visible.saturating_sub(1);
        }
    }

    pub(crate) fn client_disconnected(&self, view: View, was_visible: bool) {
        let mut channels = self.channels.lock().expect("overlay hub lock poisoned");
        let ch = &mut channels[view.index()];
        ch.connected = ch.connected.saturating_sub(1);
        if was_visible {
            ch.visible = ch.visible.saturating_sub(1);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn hub() -> OverlayHub {
        OverlayHub::with_clock(Arc::new(|| 1_000))
    }

    #[test]
    fn wire_format_matches_the_adr() {
        let h = hub();
        h.publish_snapshot(View::Balance, json!({"qc": 5}));
        let (snap, _) = h.subscribe(View::Balance);
        let wire: Value = serde_json::from_str(&snap.unwrap().to_wire(2_000)).unwrap();
        assert_eq!(
            wire,
            json!({"v":1,"type":"snapshot","topic":"balance","seq":1,"at":1000,"serverNow":2000,"payload":{"qc":5}})
        );
    }

    #[test]
    fn sub_topics_share_the_view_sequence() {
        let h = hub();
        h.publish_snapshot(View::Race, json!({"proto": 1}));
        let (_, mut rx) = h.subscribe(View::Race);
        assert_eq!(
            h.publish_topic_event(View::Race, "race.frame", json!({"tick": 1}), None),
            2
        );
        let wire: Value = serde_json::from_str(&rx.try_recv().unwrap().to_wire(5)).unwrap();
        assert_eq!(wire["topic"], "race.frame");
        assert_eq!(wire["type"], "event");
        assert_eq!(wire["seq"], 2);
    }

    #[test]
    #[should_panic(expected = "not under view")]
    fn a_sub_topic_of_another_view_is_refused() {
        hub().publish_topic_event(View::Race, "coin.frame", json!({}), None);
    }

    #[test]
    fn seq_is_per_view_and_events_are_not_kept() {
        let h = hub();
        assert_eq!(h.publish_snapshot(View::Coin, json!({})), 1);
        assert_eq!(h.publish_event(View::Coin, json!({}), Some("c1".into())), 2);
        assert_eq!(h.publish_snapshot(View::Quiz, json!({})), 1);
        let (snap, _) = h.subscribe(View::Coin);
        assert_eq!(snap.unwrap().seq, 1);
        let (none, _) = h.subscribe(View::Race);
        assert!(none.is_none());
        h.clear(View::Coin);
        assert!(h.subscribe(View::Coin).0.is_none());
    }

    #[test]
    fn subscribers_get_only_what_comes_after_their_snapshot() {
        let h = hub();
        h.publish_snapshot(View::Alerts, json!({"n": 1}));
        let (snap, mut rx) = h.subscribe(View::Alerts);
        assert_eq!(snap.unwrap().seq, 1);
        h.publish_event(View::Alerts, json!({"n": 2}), Some("a2".into()));
        let got = rx.try_recv().unwrap();
        assert_eq!(
            (got.seq, got.kind, got.cue.as_deref()),
            (2, EnvelopeKind::Event, Some("a2"))
        );
        assert!(rx.try_recv().is_err());
    }

    #[test]
    fn giveaway_winner_is_hidden_until_drawn() {
        let h = hub();
        h.publish_snapshot(
            View::Giveaway,
            json!({"state": "closed", "winnerDisplayName": "Leak"}),
        );
        let (snap, _) = h.subscribe(View::Giveaway);
        assert_eq!(snap.unwrap().payload["winnerDisplayName"], Value::Null);
        h.publish_snapshot(
            View::Giveaway,
            json!({"state": "drawn", "winnerDisplayName": "Pilot"}),
        );
        let (snap, _) = h.subscribe(View::Giveaway);
        assert_eq!(snap.unwrap().payload["winnerDisplayName"], "Pilot");
        // The roulette's entrant list waits for the draw as well.
        let entrants = json!([{"displayName": "Pilot", "weight": 3}]);
        h.publish_snapshot(
            View::Giveaway,
            json!({"state": "closed", "entrants": entrants}),
        );
        let (snap, _) = h.subscribe(View::Giveaway);
        assert!(snap.unwrap().payload.get("entrants").is_none());
        h.publish_snapshot(
            View::Giveaway,
            json!({"state": "drawn", "winnerDisplayName": "Pilot", "entrants": entrants}),
        );
        let (snap, _) = h.subscribe(View::Giveaway);
        assert_eq!(snap.unwrap().payload["entrants"], entrants);
        // Other views are not touched.
        h.publish_snapshot(View::Race, json!({"winnerDisplayName": "x"}));
        assert_eq!(
            h.subscribe(View::Race).0.unwrap().payload["winnerDisplayName"],
            "x"
        );
    }

    #[test]
    fn oversized_or_empty_cues_are_dropped() {
        let h = hub();
        h.publish_event(View::Alerts, json!({}), Some(String::new()));
        h.publish_snapshot_with_cue(View::Alerts, json!({}), "x".repeat(129));
        let (snap, _) = h.subscribe(View::Alerts);
        assert_eq!(snap.unwrap().cue, None);
    }
}
