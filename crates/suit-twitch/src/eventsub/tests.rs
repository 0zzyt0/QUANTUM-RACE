use super::{protocol::*, *};
use crate::fixtures::database;
use serde_json::{Value, json};
use suit_core::DataEnvironment::*;
use time::{OffsetDateTime, format_description::well_known::Rfc3339};

pub(super) fn message(kind: &str) -> Value {
    json!({"metadata":{"message_id":"msg-1","message_type":kind,
        "message_timestamp":OffsetDateTime::now_utc().format(&Rfc3339).unwrap()},"payload":{}})
}

pub(super) fn notice(i: usize, session: &str) -> Value {
    let (kind, version) = TOPICS[i];
    let mut v = message("notification");
    v["metadata"]["subscription_type"] = json!(kind);
    v["metadata"]["subscription_version"] = json!(version);
    let mut sub = subscription(kind, version, "456", session);
    sub["id"] = json!(format!("sub-{i}"));
    sub["status"] = json!("enabled");
    v["payload"]["subscription"] = sub;
    v["payload"]["event"] = json!({
        "user_id":"77","user_login":"alice","user_name":"Alice","broadcaster_user_id":"456",
        "tier":"3000","is_gift":true,"is_anonymous":false,"cumulative_months":12,
        "total":5,"bits":10,"message":"discard this","id":"train","level":2,
        "to_broadcaster_user_id":"456","from_broadcaster_user_id":"78",
        "from_broadcaster_user_login":"bob","from_broadcaster_user_name":"Bob","viewers":3,
        "followed_at":"2026-01-01T10:00:00Z","started_at":"2026-01-01T10:00:00Z",
        "expires_at":"2026-01-01T10:05:00Z","ended_at":"2026-01-01T10:07:00Z"
    });
    if kind == "stream.online" {
        v["payload"]["event"] = json!({"broadcaster_user_id":"456","id":"789","type":"live","started_at":"2025-01-01T10:00:00Z"});
    } else if kind == "stream.offline" {
        v["payload"]["event"] = json!({"broadcaster_user_id":"456"});
    }
    v
}

fn read(v: &Value) -> Result<Ingress<Event>> {
    let ids = TOPICS
        .iter()
        .enumerate()
        .map(|(i, (k, _))| (format!("sub-{i}"), *k))
        .collect();
    notification(v, "456", "s", &ids, suit_core::now_millis())
}

#[test]
fn normalizes_all_topics_without_free_text_or_anonymous_identity() {
    for i in 0..TOPICS.len() {
        let v = notice(i, "s");
        let event = read(&v).unwrap();
        assert!(!format!("{event:?}").contains("discard this"));
        assert!(matches!(
            (i, event.payload),
            (0, Event::Follow { .. })
                | (
                    1,
                    Event::Subscribe {
                        tier: Tier::Three,
                        is_gift: true,
                        ..
                    }
                )
                | (2, Event::End { .. })
                | (
                    3,
                    Event::Resub {
                        cumulative_months: 12,
                        ..
                    }
                )
                | (
                    4,
                    Event::Gift {
                        count: 5,
                        giver: Some(_),
                        ..
                    }
                )
                | (5, Event::Cheer { bits: 10, .. })
                | (6, Event::Raid { viewers: 3, .. })
                | (
                    7,
                    Event::HypeTrain {
                        phase: Phase::Begin,
                        ..
                    }
                )
                | (
                    8,
                    Event::HypeTrain {
                        phase: Phase::Progress,
                        ..
                    }
                )
                | (
                    9,
                    Event::HypeTrain {
                        phase: Phase::End,
                        ..
                    }
                )
                | (10, Event::StreamOnline { .. })
                | (11, Event::StreamOffline)
        ));
    }
    for i in [4, 5] {
        let mut v = notice(i, "s");
        v["payload"]["event"]["is_anonymous"] = json!(true);
        let event = read(&v).unwrap();
        assert_eq!(event.twitch_user_id, None);
        assert!(!format!("{event:?}").contains("Alice"));
    }
}

#[test]
fn rejects_stale_misdirected_revoked_and_invalid_notifications() {
    let v = notice(1, "s");
    for (path, bad) in [
        ("/metadata/subscription_version", json!("2")),
        ("/payload/subscription/id", json!("other")),
        ("/payload/subscription/transport/session_id", json!("other")),
        (
            "/payload/subscription/condition/broadcaster_user_id",
            json!("23"),
        ),
        ("/payload/event/broadcaster_user_id", json!("23")),
        ("/payload/event/tier", json!("admin")),
        ("/payload/event/user_id", json!("bad")),
    ] {
        let mut item = v.clone();
        *item.pointer_mut(path).unwrap() = bad;
        assert!(read(&item).is_err());
    }
    let raw = v.to_string();
    let now = suit_core::now_millis();
    assert!(envelope(&raw, now + 601_000).is_err());
    assert!(envelope(&raw, now - 31_000).is_err());
    let mut rev = v;
    rev["metadata"]["message_type"] = json!("revocation");
    assert_eq!(
        read(&rev).unwrap_err().code,
        ErrorCode::InvalidStateTransition
    );
}

#[derive(Default)]
pub(super) struct Policy {
    pub(super) states: Vec<StreamState>,
    pub(super) health: Vec<WatcherHealth>,
    pub(super) changes: Option<tokio::sync::mpsc::UnboundedSender<StreamState>>,
    pub(super) commits: Vec<Outcome>,
    pub(super) ready: Option<tokio::sync::oneshot::Sender<()>>,
    pub(super) fail: bool,
    pub(super) outcome: Option<Outcome>,
}

impl Effects for Policy {
    fn stream_state(&mut self, state: StreamState) {
        if let Some(changes) = &self.changes {
            let _ = changes.send(state.clone());
        }
        self.states.push(state);
    }
    fn watcher_health(&mut self, health: WatcherHealth) {
        self.health.push(health);
    }
    async fn apply(&mut self, c: &mut SqliteConnection, _: &Ingress<Event>) -> Result<Outcome> {
        sqlx::query("INSERT INTO application_settings(key,value_json,updated_at) VALUES('test_effect','1',1)
            ON CONFLICT(key) DO UPDATE SET updated_at=updated_at+1").execute(c).await.map_err(storage)?;
        if self.fail {
            return Err(Error::internal("simulated failure"));
        }
        Ok(self.outcome.unwrap_or(Outcome::Applied))
    }
    fn committed(&mut self, _: &Ingress<Event>, result: Outcome) {
        self.commits.push(result);
        if let Some(tx) = self.ready.take() {
            let _ = tx.send(());
        }
    }
}

#[tokio::test]
async fn rolls_back_then_deduplicates_concurrent_delivery() {
    let (_dir, pool) = database(Production).await;
    let event = read(&notice(1, "s")).unwrap();
    let mut a = Policy {
        fail: true,
        ..Policy::default()
    };
    assert!(
        process(&pool, "456", Production, &event, &mut a, None)
            .await
            .is_err()
    );
    assert!(a.commits.is_empty());
    assert_eq!(
        sqlx::query_scalar::<_, i64>(
            "SELECT (SELECT COUNT(*) FROM users)+(SELECT COUNT(*) FROM twitch_event_receipts)
        +(SELECT COUNT(*) FROM application_settings WHERE key='test_effect')"
        )
        .fetch_one(&pool)
        .await
        .unwrap(),
        0
    );
    a.fail = false;
    let mut b = Policy::default();
    let (x, y) = tokio::join!(
        process(&pool, "456", Production, &event, &mut a, None),
        process(&pool, "456", Production, &event, &mut b, None)
    );
    x.unwrap();
    y.unwrap();
    assert_eq!(a.commits.len() + b.commits.len(), 1);
    assert_eq!(
        sqlx::query_scalar::<_, i64>(
            "SELECT updated_at FROM application_settings WHERE key='test_effect'"
        )
        .fetch_one(&pool)
        .await
        .unwrap(),
        1
    );
    let mut older = read(&notice(2, "s")).unwrap();
    older.sent_at = event.sent_at - 1;
    assert_eq!(
        process(&pool, "456", Production, &older, &mut a, None)
            .await
            .unwrap_err()
            .code,
        ErrorCode::Conflict
    );
    older.event_id = "end".into();
    process(&pool, "456", Production, &older, &mut a, None)
        .await
        .unwrap();
    assert_eq!(
        sqlx::query_scalar::<_, String>("SELECT tier FROM subscription_status")
            .fetch_one(&pool)
            .await
            .unwrap(),
        "tier3"
    );
}

#[tokio::test]
async fn receipts_are_independent_and_reject_crossed_profiles() {
    let (_d, pool) = database(Production).await;
    let (_e, demo) = database(Demo).await;
    for (label, outcome) in [("paused", Outcome::Paused), ("ignored", Outcome::Ignored)] {
        let mut e = read(&notice(0, "s")).unwrap();
        e.event_id = label.into();
        let mut p = Policy {
            outcome: Some(outcome),
            ..Policy::default()
        };
        assert_eq!(
            process(&demo, "456", Production, &e, &mut p, None)
                .await
                .unwrap_err()
                .code,
            ErrorCode::Conflict
        );
        process(&pool, "456", Production, &e, &mut p, None)
            .await
            .unwrap();
        process(&pool, "456", Production, &e, &mut p, None)
            .await
            .unwrap();
        assert_eq!(p.commits, [outcome]);
        assert_eq!(
            process(&pool, "456", Demo, &e, &mut p, None)
                .await
                .unwrap_err()
                .code,
            ErrorCode::Conflict
        );
        process(&demo, "456", Demo, &e, &mut p, None).await.unwrap();
        process(&demo, "456", Demo, &e, &mut p, None).await.unwrap();
        assert_eq!(p.commits, [outcome, outcome]);
        assert_eq!(
            sqlx::query_scalar::<_, String>(
                "SELECT outcome FROM twitch_event_receipts WHERE message_id=?"
            )
            .bind(label)
            .fetch_one(&pool)
            .await
            .unwrap(),
            label
        );
    }
}

#[tokio::test]
async fn installation_boundary_excludes_delayed_receipts() {
    let (_dir, pool) = database(Production).await;
    let mut policy = Policy::default();
    let mut e = read(&notice(0, "s")).unwrap();
    sqlx::query("INSERT INTO application_settings VALUES ('suit_profile_installed','null',?)")
        .bind(e.sent_at)
        .execute(&pool)
        .await
        .unwrap();
    assert!(
        !process(&pool, "456", Production, &e, &mut policy, None)
            .await
            .unwrap()
    );
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM twitch_event_receipts")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(count, 0);
    e.sent_at += 1;
    e.received_at += 1;
    assert!(
        process(&pool, "456", Production, &e, &mut policy, None)
            .await
            .unwrap()
    );
}

#[tokio::test]
async fn receipt_failure_rolls_back_policy_and_membership() {
    let (_dir, pool) = database(Production).await;
    sqlx::query(
        "CREATE TRIGGER test_failure BEFORE INSERT ON twitch_event_receipts
        BEGIN SELECT RAISE(ABORT,'simulated receipt failure'); END",
    )
    .execute(&pool)
    .await
    .unwrap();
    let mut policy = Policy::default();
    let e = read(&notice(0, "s")).unwrap();
    assert!(
        process(&pool, "456", Production, &e, &mut policy, None)
            .await
            .is_err()
    );
    assert!(policy.commits.is_empty());
    assert_eq!(
        sqlx::query_scalar::<_, i64>(
            "SELECT (SELECT COUNT(*) FROM users)
        +(SELECT COUNT(*) FROM application_settings WHERE key='test_effect')"
        )
        .fetch_one(&pool)
        .await
        .unwrap(),
        0
    );
}

#[tokio::test]
async fn overlapping_snapshot_does_not_clear_newer_live_memberships() {
    let (_dir, pool) = database(Production).await;
    let mut policy = Policy::default();
    for (topic, roster) in [(0, Roster::Followers), (1, Roster::Subscribers)] {
        let mut e = read(&notice(topic, "s")).unwrap();
        e.event_id = format!("event-{topic}");
        process(&pool, "456", Production, &e, &mut policy, None)
            .await
            .unwrap();
        let mut tx = begin(&pool, "456", Production).await.unwrap();
        roster
            .apply(&mut tx, &[], e.sent_at - 1, true)
            .await
            .unwrap();
        tx.commit().await.unwrap();
    }
    assert_eq!(
        sqlx::query_as::<_, (String, bool)>(
            "SELECT tier,is_follower FROM users u JOIN subscription_status s ON s.user_id=u.id"
        )
        .fetch_one(&pool)
        .await
        .unwrap(),
        ("tier3".into(), true)
    );
}

#[tokio::test]
async fn busy_writer_retries_the_same_event_and_reports_exhaustion_without_effects() {
    use std::{sync::Arc, time::Duration};
    use tokio::sync::Notify;
    let (_dir, pool) = database(Production).await;
    let released = Arc::new(Notify::new());
    let signal = released.clone();
    // Force immediate SQLITE_BUSY on a second real connection. Wait for
    // the failed checkout to return before releasing the competing writer.
    let reader = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(1)
        .after_release(move |_, _| {
            signal.notify_one();
            Box::pin(async { Ok(true) })
        })
        .connect_with(
            (*pool.connect_options())
                .clone()
                .busy_timeout(Duration::ZERO),
        )
        .await
        .unwrap();
    let mut policy = Policy::default();
    let mut event = read(&notice(0, "s")).unwrap();
    let writer = pool.begin_with("BEGIN IMMEDIATE").await.unwrap();
    let release = async {
        released.notified().await;
        writer.rollback().await.unwrap();
    };
    let (result, ()) = tokio::time::timeout(Duration::from_secs(5), async {
        tokio::join!(
            process(&reader, "456", Production, &event, &mut policy, None),
            release
        )
    })
    .await
    .unwrap();
    result.unwrap();
    assert_eq!(policy.commits, [Outcome::Applied]);

    let writer = pool.begin_with("BEGIN IMMEDIATE").await.unwrap();
    event.event_id = "second".into();
    let err = process(&reader, "456", Production, &event, &mut policy, None)
        .await
        .unwrap_err();
    assert_eq!(err.details, Some(json!({"storage":"busy"})));
    assert_eq!(err.message, "Twitch storage operation failed");
    writer.rollback().await.unwrap();
    assert_eq!(policy.commits, [Outcome::Applied]);
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM twitch_event_receipts")
            .fetch_one(&pool)
            .await
            .unwrap(),
        1
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>(
            "SELECT updated_at FROM application_settings WHERE key='test_effect'"
        )
        .fetch_one(&pool)
        .await
        .unwrap(),
        1
    );
}

#[test]
fn validates_live_transitions_and_never_treats_the_channel_as_a_viewer() {
    for index in [10, 11] {
        let v = notice(index, "s");
        assert_eq!(read(&v).unwrap().twitch_user_id, None);
        assert_eq!(
            v["payload"]["subscription"]["condition"],
            json!({"broadcaster_user_id":"456"})
        );
        let mut other = v;
        other["payload"]["event"]["broadcaster_user_id"] = json!("457");
        assert!(read(&other).is_err());
    }
    for (field, value) in [
        ("type", json!("rerun")),
        ("id", json!("0")),
        ("started_at", json!("2099-01-01T00:00:00Z")),
        ("started_at", Value::Null),
    ] {
        let mut v = notice(10, "s");
        v["payload"]["event"][field] = value;
        assert!(read(&v).is_err());
    }
}

/// SQP-080: every EventSub integrity rejection names its invariant with a
/// static reason (and, where useful, the event kind, field name or a clock
/// delta), never a value from the payload.
#[test]
fn every_integrity_rejection_carries_a_static_reason() {
    let reason = |e: &Error| -> (String, Value) {
        assert_eq!(e.code, ErrorCode::IntegrityError);
        let d = e.details.clone().expect("integrity error without details");
        (d["reason"].as_str().expect("no reason").to_owned(), d)
    };
    let cases: [(usize, &str, Value, &str); 12] = [
        (
            1,
            "/metadata/subscription_version",
            json!("2"),
            "eventsub_metadata_topic",
        ),
        (
            1,
            "/metadata/message_type",
            json!("keepalive"),
            "eventsub_message_type",
        ),
        (
            1,
            "/payload/subscription/id",
            json!("other"),
            "eventsub_unknown_subscription",
        ),
        (
            1,
            "/payload/subscription/id",
            json!("bad id!"),
            "eventsub_opaque_id",
        ),
        (
            1,
            "/payload/subscription/transport/session_id",
            json!("x"),
            "eventsub_transport",
        ),
        (
            1,
            "/payload/event/broadcaster_user_id",
            json!("23"),
            "eventsub_event_broadcaster",
        ),
        (
            1,
            "/payload/event/tier",
            json!("admin"),
            "eventsub_event_field",
        ),
        (1, "/payload/event/user_id", json!("bad"), "user_id"),
        (
            1,
            "/payload/event/is_gift",
            json!("yes"),
            "eventsub_event_field",
        ),
        (
            10,
            "/payload/event/type",
            json!("rerun"),
            "eventsub_event_shape",
        ),
        (
            10,
            "/payload/event/started_at",
            json!("2099-01-01T00:00:00Z"),
            "eventsub_online_started_in_future",
        ),
        (
            1,
            "/metadata/message_timestamp",
            json!("yesterday"),
            "eventsub_message_timestamp",
        ),
    ];
    for (topic, path, bad, want) in cases {
        let mut item = notice(topic, "s");
        *item.pointer_mut(path).unwrap() = bad.clone();
        let err = read(&item).unwrap_err();
        let (got, details) = reason(&err);
        assert_eq!(got, want, "{path}");
        let text = details.to_string();
        if let Some(b) = bad.as_str() {
            assert!(!text.contains(b), "{path} leaked its value");
        }
        if !matches!(want, "eventsub_unknown_subscription" | "eventsub_opaque_id") {
            assert!(details["kind"].is_string(), "{path} has no kind");
        }
    }
    let mut item = notice(1, "s");
    item["payload"]["event"]["tier"] = Value::Null;
    assert_eq!(read(&item).unwrap_err().details.unwrap()["field"], "tier");
    let mut item = notice(10, "s");
    item["payload"]["event"]["started_at"] = json!("2099-01-01T00:00:00Z");
    let d = read(&item).unwrap_err().details.unwrap();
    assert!(d["aheadMs"].as_i64().unwrap() > 0);

    let raw = notice(1, "s").to_string();
    let now = suit_core::now_millis();
    let d = envelope(&raw, now + 601_000).unwrap_err().details.unwrap();
    assert_eq!(d["reason"], "eventsub_message_age");
    assert!(d["ageMs"].as_i64().unwrap() >= 601_000);
    assert_eq!(
        envelope("{", now).unwrap_err().details.unwrap()["reason"],
        "eventsub_json"
    );
    let mut no_payload = notice(1, "s");
    no_payload["payload"] = json!(null);
    assert_eq!(
        envelope(&no_payload.to_string(), now)
            .unwrap_err()
            .details
            .unwrap()["reason"],
        "eventsub_payload"
    );
}
