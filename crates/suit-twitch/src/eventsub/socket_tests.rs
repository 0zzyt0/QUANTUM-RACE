use super::super::tests::{Policy, message, notice};
use super::*;
use crate::fixtures::{database, helix_for};
use serde_json::json;
use suit_core::DataEnvironment::{self, Demo, Production};
use tokio::{net::TcpListener, sync::oneshot};
use tokio_tungstenite::accept_async;
use wiremock::{
    Mock, ResponseTemplate,
    matchers::{body_json, header, method, path, query_param},
};

fn text(v: Value) -> Message {
    Message::Text(v.to_string().into())
}

async fn welcome(listener: &TcpListener, session: &str) -> WebSocketStream<TcpStream> {
    let (stream, _) = listener.accept().await.unwrap();
    let mut ws = accept_async(stream).await.unwrap();
    let mut v = message("session_welcome");
    v["payload"]["session"] =
        json!({"id":session,"status":"connected","keepalive_timeout_seconds":10});
    ws.send(text(v)).await.unwrap();
    ws
}

#[test]
fn reconnect_target_is_pinned() {
    assert!(reconnect_url("wss://eventsub.wss.twitch.tv/ws?reconnect=abc").is_ok());
    for bad in [
        "ws://eventsub.wss.twitch.tv/ws?id=1",
        "wss://eventsub.wss.twitch.tv.evil.test/ws?x",
        "wss://eventsub.wss.twitch.tv@evil.test/ws?x",
        "wss://eventsub.wss.twitch.tv:444/ws?x",
        "wss://eventsub.wss.twitch.tv/ws?x#fragment",
        "wss://eventsub.wss.twitch.tv/ws?x\n",
    ] {
        assert!(reconnect_url(bad).is_err())
    }
}

#[tokio::test]
async fn subscribes_with_broadcaster_handles_ping_and_revocation() {
    for environment in [Demo, Production] {
        exercise_subscriptions(environment).await;
    }
}

async fn exercise_subscriptions(environment: DataEnvironment) {
    let (h, api) = helix_for(environment).await;
    streams(&api, live()).await;
    mock_subscriptions(&api, "session").await;
    let (_dir, pool) = database(environment).await;
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("ws://{}/ws", listener.local_addr().unwrap());
    let server = async {
        let mut ws = welcome(&listener, "session").await;
        ws.send(Message::Ping(vec![42].into())).await.unwrap();
        assert_eq!(
            ws.next().await.unwrap().unwrap(),
            Message::Pong(vec![42].into())
        );
        ws.send(text(message("session_keepalive"))).await.unwrap();
        let mut v = notice(0, "session");
        ws.send(text(v.clone())).await.unwrap();
        ws.send(text(v.clone())).await.unwrap();
        v["metadata"]["message_type"] = json!("revocation");
        v["payload"]["subscription"]["status"] = json!("authorization_revoked");
        ws.send(text(v)).await.unwrap();
    };
    let (_tx, stop) = watch::channel(false);
    let mut policy = Policy::default();
    let worker = supervise(&h, "456", &pool, &mut policy, stop, &url);
    fn require_send<T: Send>(_: &T) {}
    require_send(&worker);
    let ((), result) = timeout(Duration::from_secs(8), async {
        tokio::join!(server, worker)
    })
    .await
    .unwrap();
    assert_eq!(result.unwrap_err().code, ErrorCode::InvalidStateTransition);
    assert_eq!(policy.commits.len(), 1);
    assert!(
        matches!(policy.states.as_slice(), [StreamState::Unknown,StreamState::Live{id,..},StreamState::Unknown] if id == "789")
    );
}

#[tokio::test]
async fn reconnect_drains_old_socket_then_recognizes_redelivery() {
    let environment = Production;
    let (_dir, pool) = database(environment).await;
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("ws://{}/ws", listener.local_addr().unwrap());
    let (old, server) = tokio::join!(open(&url), welcome(&listener, "old"));
    let mut old = old.unwrap();
    let mut server = server;
    let mut item = notice(1, "old");
    server.send(text(item.clone())).await.unwrap();
    let (_tx, stop) = watch::channel(false);
    let (ready, rx) = oneshot::channel();
    let mut policy = Policy {
        ready: Some(ready),
        ..Policy::default()
    };
    let ids = Registry::from([("sub-1".into(), "channel.subscribe")]);
    let (h, _api) = helix_for(environment).await;
    let mut worker = Worker::new(&h, "456", &pool, &mut policy, stop);
    let other = async {
        rx.await.unwrap();
        let mut ws = welcome(&listener, "new").await;
        item["payload"]["subscription"]["transport"]["session_id"] = json!("new");
        ws.send(text(item)).await.unwrap();
        ws.close(None).await.unwrap();
    };
    let client = async {
        let session = worker
            .transfer(&mut old, &ids, open(&url))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(session.id, "new");
        assert!(matches!(
            worker.listen(session, ids).await,
            Err(Fault::Lost)
        ));
    };
    timeout(Duration::from_secs(8), async {
        tokio::join!(other, client)
    })
    .await
    .unwrap();
    drop(worker);
    assert_eq!(policy.commits.len(), 1);
}

#[tokio::test]
async fn profile_mismatch_stops_before_socket_or_subscription_setup() {
    for (vault, file) in [(Demo, Production), (Production, Demo)] {
        let (h, api) = helix_for(vault).await;
        let (_dir, pool) = database(file).await;
        let (_tx, stop) = watch::channel(false);
        let mut policy = Policy::default();
        let err = supervise(&h, "456", &pool, &mut policy, stop, "invalid-url")
            .await
            .unwrap_err();
        assert_eq!(err.code, ErrorCode::Conflict);
        assert_eq!(err.details, Some(json!({"twitch":"PROFILE_MISMATCH"})));
        assert!(policy.commits.is_empty());
        assert!(
            api.received_requests()
                .await
                .unwrap()
                .iter()
                .all(|r| r.url.path() == "/validate")
        );
    }
}

fn live() -> Value {
    json!({"data":[{"type":"live","user_id":"456","id":"789","viewer_count":7,"started_at":"2025-01-01T10:00:00Z"}]})
}

async fn streams(api: &wiremock::MockServer, response: Value) {
    Mock::given(method("GET"))
        .and(path("/streams"))
        .and(query_param("user_id", "456"))
        .and(query_param("type", "live"))
        .and(header("Authorization", "Bearer fake-access"))
        .respond_with(ResponseTemplate::new(200).set_body_json(response))
        .up_to_n_times(1)
        .expect(1)
        .mount(api)
        .await;
}

#[tokio::test]
async fn online_requires_confirmation_and_old_notices_cannot_reopen_after_offline() {
    let (h, api) = helix_for(Demo).await;
    let (_d, pool) = database(Demo).await;
    let (_tx, stop) = watch::channel(false);
    let mut policy = Policy::default();
    let ids = Registry::from([
        ("sub-10".into(), "stream.online"),
        ("sub-11".into(), "stream.offline"),
    ]);
    let mut worker = Worker::new(&h, "456", &pool, &mut policy, stop).without_offline_grace();
    streams(&api, json!({"data":[]})).await;
    worker.refresh().await.unwrap();
    assert_eq!(worker.stream, StreamState::Offline);
    streams(&api, live()).await;
    let mut start = notice(10, "s");
    worker.dispatch(start.clone(), "s", &ids).await.unwrap();
    worker.dispatch(start.clone(), "s", &ids).await.unwrap();
    assert!(
        matches!(&worker.stream,StreamState::Live{id,started_at,verified_at} if id=="789" && started_at<=verified_at)
    );
    let mut end = notice(11, "s");
    end["metadata"]["message_id"] = json!("end-1");
    worker.dispatch(end.clone(), "s", &ids).await.unwrap();
    worker.dispatch(end, "s", &ids).await.unwrap();
    start["metadata"]["message_id"] = json!("late-start");
    worker.dispatch(start, "s", &ids).await.unwrap();
    assert_eq!(worker.stream, StreamState::Offline);
    assert_eq!(worker.effects.commits.len(), 3);
    assert_eq!(worker.effects.states.len(), 4);
    assert_eq!(
        api.received_requests()
            .await
            .unwrap()
            .iter()
            .filter(|r| r.url.path() == "/streams")
            .count(),
        2
    );
    drop(worker);
    assert_eq!(policy.states.last(), Some(&StreamState::Unknown));
}

#[tokio::test]
async fn a_failed_stream_check_clears_live_state_without_claiming_offline() {
    let (h, api) = helix_for(Production).await;
    let (_d, pool) = database(Production).await;
    let (_tx, stop) = watch::channel(false);
    let mut policy = Policy::default();
    let mut worker = Worker::new(&h, "456", &pool, &mut policy, stop);
    streams(&api, live()).await;
    worker.refresh().await.unwrap();
    Mock::given(path("/streams"))
        .respond_with(ResponseTemplate::new(503))
        .expect(1)
        .mount(&api)
        .await;
    worker.refresh().await.unwrap();
    assert!(worker.next_check.is_some());
    assert_eq!(worker.stream, StreamState::Unknown);
    assert!(matches!(
        worker.effects.states.as_slice(),
        [StreamState::Live { .. }, StreamState::Unknown]
    ));
}

async fn mock_subscriptions(api: &wiremock::MockServer, session: &str) {
    for (i, (kind, version)) in TOPICS.iter().enumerate() {
        let body = subscription(kind, version, "456", session);
        let mut response = body.clone();
        response["id"] = json!(format!("sub-{i}"));
        response["status"] = json!("enabled");
        Mock::given(method("POST"))
            .and(path("/eventsub/subscriptions"))
            .and(body_json(body))
            .and(header("Authorization", "Bearer fake-access"))
            .and(header("Client-Id", "testpublicclient"))
            .respond_with(ResponseTemplate::new(202).set_body_json(json!({"data":[response]})))
            .expect(1)
            .mount(api)
            .await;
    }
}

#[tokio::test]
async fn connection_loss_closes_live_interval_and_checks_again_after_reconnect() {
    let (h, api) = helix_for(Production).await;
    let (_dir, pool) = database(Production).await;
    let (_tx, stop) = watch::channel(false);
    let mut policy = Policy::default();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("ws://{}/ws", listener.local_addr().unwrap());
    mock_subscriptions(&api, "before").await;
    mock_subscriptions(&api, "after").await;
    streams(&api, live()).await;
    streams(&api, json!({"data":[]})).await;
    let server = async {
        let mut ws = welcome(&listener, "before").await;
        ws.close(None).await.unwrap();
        let mut next = welcome(&listener, "after").await;
        let mut stop = notice(0, "after");
        stop["metadata"]["message_type"] = json!("revocation");
        next.send(text(stop)).await.unwrap();
    };
    let worker = supervise_with_grace(&h, "456", &pool, &mut policy, stop, &url, 1);
    let ((), result) = timeout(Duration::from_secs(8), async {
        tokio::join!(server, worker)
    })
    .await
    .unwrap();
    assert_eq!(result.unwrap_err().code, ErrorCode::InvalidStateTransition);
    assert!(matches!(
        policy.states.as_slice(),
        [
            StreamState::Unknown,
            StreamState::Live { .. },
            StreamState::Unknown,
            StreamState::Offline,
            StreamState::Unknown
        ]
    ));
}

#[tokio::test]
async fn lagging_helix_retries_only_the_matching_stream_and_offline_cancels_the_probe() {
    let (h, api) = helix_for(Demo).await;
    let (_d, pool) = database(Demo).await;
    let (_tx, stop) = watch::channel(false);
    let mut policy = Policy::default();
    let ids = Registry::from([
        ("sub-10".into(), "stream.online"),
        ("sub-11".into(), "stream.offline"),
    ]);
    let mut w = Worker::new(&h, "456", &pool, &mut policy, stop);
    streams(&api, json!({"data":[]})).await;
    w.dispatch(notice(10, "s"), "s", &ids).await.unwrap();
    assert_eq!(w.stream, StreamState::Unknown);
    assert_eq!(w.probe.as_ref().unwrap().retries, 1);
    let mut wrong = live();
    wrong["data"][0]["id"] = json!("1000");
    streams(&api, wrong).await;
    w.refresh().await.unwrap();
    assert_eq!(w.stream, StreamState::Unknown);
    assert_eq!(w.probe.as_ref().unwrap().retries, 2);
    streams(&api, live()).await;
    w.refresh().await.unwrap();
    assert!(matches!(w.stream, StreamState::Live { .. }));
    assert!(w.probe.is_none());
    let mut newer = notice(10, "s");
    newer["metadata"]["message_id"] = json!("other");
    newer["payload"]["event"]["id"] = json!("790");
    newer["payload"]["event"]["started_at"] = json!("2025-01-02T10:00:00Z");
    streams(&api, json!({"data":[]})).await;
    w.dispatch(newer, "s", &ids).await.unwrap();
    assert_eq!(w.stream, StreamState::Unknown);
    let mut end = notice(11, "s");
    end["metadata"]["message_id"] = json!("end");
    w.dispatch(end, "s", &ids).await.unwrap();
    assert_eq!(w.stream, StreamState::Offline);
    assert!(w.probe.is_none());
}

#[tokio::test]
async fn delayed_online_is_rechecked_on_the_socket_and_shutdown_clears_the_interval() {
    let (h, api) = helix_for(Demo).await;
    let (_dir, pool) = database(Demo).await;
    let (tx, stop) = watch::channel(false);
    let (changes, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let mut policy = Policy {
        changes: Some(changes),
        ..Policy::default()
    };
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("ws://{}/ws", listener.local_addr().unwrap());
    mock_subscriptions(&api, "session").await;
    streams(&api, json!({"data":[]})).await;
    streams(&api, json!({"data":[]})).await;
    streams(&api, live()).await;
    let server = async {
        let mut ws = welcome(&listener, "session").await;
        assert_eq!(rx.recv().await, Some(StreamState::Unknown));
        assert_eq!(rx.recv().await, Some(StreamState::Offline));
        ws.send(text(notice(10, "session"))).await.unwrap();
        assert_eq!(rx.recv().await, Some(StreamState::Unknown));
        assert!(matches!(rx.recv().await,Some(StreamState::Live{id,..}) if id=="789"));
        tx.send(true).unwrap();
        assert_eq!(rx.recv().await, Some(StreamState::Unknown));
    };
    let worker = supervise(&h, "456", &pool, &mut policy, stop, &url);
    let ((), result) = timeout(Duration::from_secs(8), async {
        tokio::join!(server, worker)
    })
    .await
    .unwrap();
    result.unwrap();
    assert_eq!(policy.commits.len(), 1);
}

#[tokio::test]
async fn committed_end_survives_stale_helix_and_worker_restart() {
    restart_after_end(false).await;
}

#[tokio::test]
async fn committed_end_allows_a_quick_restart_even_without_the_online_notice() {
    restart_after_end(true).await;
}

async fn restart_after_end(replacement: bool) {
    let (h, api) = helix_for(Demo).await;
    let (_dir, pool) = database(Demo).await;
    let (tx, stop) = watch::channel(false);
    let mut policy = Policy::default();
    let mut w = Worker::new(&h, "456", &pool, &mut policy, stop.clone()).without_offline_grace();
    streams(&api, live()).await;
    w.refresh().await.unwrap();
    let (end, _, b, ids) = quick_restart();
    w.dispatch(end, "s", &ids).await.unwrap();
    assert_eq!(w.stream, StreamState::Offline);
    assert!(w.next_check.is_some());
    streams(&api, live()).await;
    w.refresh().await.unwrap();
    assert_eq!(w.stream, StreamState::Offline);
    assert!(w.next_check.is_some());
    drop(w);

    // Reconstruct from the profile database, with a different Effects instance.
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("ws://{}/ws", listener.local_addr().unwrap());
    mock_subscriptions(&api, "restart").await;
    streams(&api, if replacement { b } else { live() }).await;
    let (changes, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let mut restarted = Policy {
        changes: Some(changes),
        ..Policy::default()
    };
    let server = async {
        let _ws = welcome(&listener, "restart").await;
        assert_eq!(rx.recv().await, Some(StreamState::Unknown));
        let state = rx.recv().await.unwrap();
        if replacement {
            assert!(matches!(state, StreamState::Live {id,..} if id == "790"));
        } else {
            assert_eq!(state, StreamState::Offline);
        }
        tx.send(true).unwrap();
    };
    let worker = supervise(&h, "456", &pool, &mut restarted, stop, &url);
    let ((), result) = timeout(Duration::from_secs(8), async {
        tokio::join!(server, worker)
    })
    .await
    .unwrap();
    result.unwrap();
    assert_eq!(restarted.states.last(), Some(&StreamState::Unknown));
}

#[tokio::test]
async fn periodic_reads_preserve_the_same_interval_and_close_on_change_or_failure() {
    let (h, _api) = helix_for(Production).await;
    let (_dir, pool) = database(Production).await;
    let (_tx, stop) = watch::channel(false);
    let mut policy = Policy::default();
    let mut w = Worker::new(&h, "456", &pool, &mut policy, stop).without_offline_grace();
    let sample = |id: &str, started_at| {
        Ok(Some(Stream {
            id: id.into(),
            started_at,
            viewers: 5,
        }))
    };
    let before = Instant::now();
    w.observe(sample("789", 100)).await.unwrap();
    assert!(w.next_check.unwrap() >= before + Duration::from_secs(15));
    let first = w.stream.clone();
    w.observe(sample("789", 100)).await.unwrap();
    assert_eq!(w.stream, first);
    assert_eq!(w.effects.states.len(), 1);
    w.observe(sample("790", 200)).await.unwrap();
    assert_eq!(w.stream, StreamState::Offline);
    w.observe(sample("789", 100)).await.unwrap();
    assert_eq!(w.stream, StreamState::Offline);
    w.observe(sample("790", 200)).await.unwrap();
    assert!(matches!(&w.stream, StreamState::Live {id,..} if id == "790"));
    w.observe(Ok(None)).await.unwrap();
    assert_eq!(w.stream, StreamState::Offline);
    w.observe(sample("790", 200)).await.unwrap();
    assert_eq!(w.stream, StreamState::Offline);

    w.observe(sample("791", 300)).await.unwrap();
    let before = Instant::now();
    w.observe(Err(
        Error::internal("limited").with_details(json!({"status":429,"retryAfterMs":90000}))
    ))
    .await
    .unwrap();
    assert_eq!(w.stream, StreamState::Unknown);
    assert!(w.next_check.unwrap() >= before + Duration::from_secs(90));
    w.observe(sample("791", 300)).await.unwrap();
    assert!(matches!(w.stream, StreamState::Live { .. }));
    assert!(
        w.observe(Err(
            Error::internal("unauthorized").with_details(json!({"status":401}))
        ))
        .await
        .is_err()
    );
    assert_eq!(w.stream, StreamState::Unknown);
    assert!(w.next_check.is_none());
}

#[tokio::test]
async fn scheduled_check_detects_missed_end_without_a_reconnect() {
    scheduled_check(false).await;
}

#[tokio::test]
async fn offline_preempts_an_in_flight_periodic_read() {
    scheduled_check(true).await;
}

async fn scheduled_check(send_end: bool) {
    let (h, api) = helix_for(Demo).await;
    let (_dir, pool) = database(Demo).await;
    let (tx, stop) = watch::channel(false);
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("ws://{}/ws", listener.local_addr().unwrap());
    let (session, mut ws) = tokio::join!(open(&url), welcome(&listener, "s"));
    let (changes, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let mut policy = Policy {
        changes: Some(changes),
        ..Policy::default()
    };
    let mut w = Worker::new(&h, "456", &pool, &mut policy, stop).without_offline_grace();
    streams(&api, live()).await;
    w.refresh().await.unwrap();
    let started = std::sync::Arc::new(tokio::sync::Notify::new());
    if send_end {
        let signal = started.clone();
        Mock::given(path("/streams"))
            .respond_with(move |_: &wiremock::Request| {
                signal.notify_one();
                ResponseTemplate::new(200)
                    .set_body_json(live())
                    .set_delay(Duration::from_secs(9))
            })
            .expect(1)
            .mount(&api)
            .await;
    } else {
        streams(&api, json!({"data":[]})).await;
    }
    w.next_check = Some(Instant::now());
    let server = async {
        assert!(matches!(rx.recv().await, Some(StreamState::Live { .. })));
        if send_end {
            started.notified().await;
            ws.send(text(notice(11, "s"))).await.unwrap();
        }
        assert_eq!(rx.recv().await, Some(StreamState::Offline));
        tx.send(true).unwrap();
    };
    let ids = Registry::from([("sub-11".into(), "stream.offline")]);
    let worker = w.listen(session.unwrap(), ids);
    let ((), result) = timeout(Duration::from_secs(5), async {
        tokio::join!(server, worker)
    })
    .await
    .unwrap();
    result.unwrap();
}

fn quick_restart() -> (Value, Value, Value, Registry) {
    let ids = Registry::from([
        ("sub-10".into(), "stream.online"),
        ("sub-11".into(), "stream.offline"),
    ]);
    let mut end = notice(11, "s");
    end["metadata"]["message_id"] = json!("end-a");
    end["metadata"]["message_timestamp"] = json!("2025-01-01T10:30:05Z");
    let mut online = notice(10, "s");
    online["metadata"]["message_id"] = json!("start-b");
    online["metadata"]["message_timestamp"] = json!("2025-01-01T10:30:10Z");
    let mut b = live();
    for stream in [&mut online["payload"]["event"], &mut b["data"][0]] {
        stream["id"] = json!("790");
        stream["started_at"] = json!("2025-01-01T10:30:00Z");
    }
    (end, online, b, ids)
}

#[tokio::test]
async fn late_end_allows_a_different_newer_stream_only_after_confirmation() {
    let (h, api) = helix_for(Demo).await;
    let (_dir, pool) = database(Demo).await;
    let (_tx, stop) = watch::channel(false);
    let mut policy = Policy::default();
    let mut w = Worker::new(&h, "456", &pool, &mut policy, stop).without_offline_grace();
    let (end, online, b, ids) = quick_restart();
    streams(&api, live()).await;
    w.refresh().await.unwrap();
    w.dispatch(end.clone(), "s", &ids).await.unwrap();
    assert_eq!(w.stream, StreamState::Offline);
    // Helix still lists A when B's notice arrives.
    streams(&api, live()).await;
    w.dispatch(online, "s", &ids).await.unwrap();
    assert!(!matches!(w.stream, StreamState::Live { .. }));
    streams(&api, b).await;
    w.refresh().await.unwrap();
    assert!(matches!(&w.stream, StreamState::Live { id, .. } if id == "790"));
    let current = w.stream.clone();
    w.dispatch(end, "s", &ids).await.unwrap();
    assert_eq!(w.stream, current, "redelivery must not end B");
}

#[tokio::test]
async fn only_a_matching_receipt_can_relax_the_notice_timestamp() {
    let (h, api) = helix_for(Production).await;
    let (_dir, pool) = database(Production).await;
    let (_tx, stop) = watch::channel(false);
    let mut policy = Policy::default();
    let mut w = Worker::new(&h, "456", &pool, &mut policy, stop).without_offline_grace();
    let (end, _, _, ids) = quick_restart();
    streams(&api, live()).await;
    w.refresh().await.unwrap();
    w.dispatch(end, "s", &ids).await.unwrap();
    let mut conn = pool.acquire().await.unwrap();
    let restored = StreamEnd::load(&mut conn).await.unwrap().unwrap();
    let at = crate::membership::timestamp("2025-01-01T10:30:00Z").unwrap();
    assert!(restored.allows("790", at));
    assert!(!restored.allows("789", at), "same ID, different start");
    assert!(!restored.allows("790", at - 1_800_000), "same start");
    assert!(!restored.allows("790", at - 1_800_001), "earlier stream");
    for sql in [
        "UPDATE application_settings SET value_json=json_set(value_json,'$.message_id','unrelated') WHERE key='suit_twitch_stream_end'",
        "UPDATE application_settings SET value_json='{}' WHERE key='suit_twitch_stream_end'",
        "DELETE FROM application_settings WHERE key='suit_twitch_stream_end'",
    ] {
        sqlx::query(sql).execute(&mut *conn).await.unwrap();
        let fallback = StreamEnd::load(&mut conn).await.unwrap().unwrap();
        assert!(!fallback.allows("790", at));
        assert!(!fallback.allows("790", at + 5_000));
        assert!(fallback.allows("790", at + 5_001));
    }
}

#[tokio::test]
async fn receipt_failure_rolls_back_the_end_identity_and_closes_the_gate() {
    let (h, api) = helix_for(Demo).await;
    let (_dir, pool) = database(Demo).await;
    let (_tx, stop) = watch::channel(false);
    let mut policy = Policy::default();
    let mut w = Worker::new(&h, "456", &pool, &mut policy, stop).without_offline_grace();
    let (end, _, _, ids) = quick_restart();
    streams(&api, live()).await;
    w.refresh().await.unwrap();
    sqlx::query(
        "CREATE TRIGGER test_failure BEFORE INSERT ON twitch_event_receipts
                 BEGIN SELECT RAISE(ABORT,'simulated receipt failure'); END",
    )
    .execute(&pool)
    .await
    .unwrap();
    assert!(w.dispatch(end, "s", &ids).await.is_err());
    assert_eq!(w.stream, StreamState::Offline);
    let count: i64 = sqlx::query_scalar(
        "SELECT (SELECT COUNT(*) FROM twitch_event_receipts)
         + (SELECT COUNT(*) FROM application_settings WHERE key='suit_twitch_stream_end')",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(count, 0);
    let remaining: String = sqlx::query_scalar(
        "SELECT json_extract(value_json,'$[0].id') FROM application_settings WHERE key='suit_twitch_stream_pending'"
    ).fetch_one(&pool).await.unwrap();
    assert_eq!(remaining, "789", "failed receipt cannot consume A");
    assert!(w.effects.commits.is_empty());
}

#[tokio::test]
async fn helix_first_then_late_offline() {
    helix_first(true, "2025-01-01T10:30:05Z").await;
}

#[tokio::test]
async fn helix_first_late_offline_during_retry() {
    helix_first(false, "2025-01-01T10:30:05Z").await;
}

#[tokio::test]
async fn helix_first_end_delayed_by_150_seconds() {
    for confirmed in [false, true] {
        helix_first(confirmed, "2025-01-01T10:32:30Z").await;
    }
}

#[tokio::test]
async fn helix_first_end_at_ten_minutes_still_belongs_to_a() {
    helix_first(true, "2025-01-01T10:40:00Z").await;
}

async fn helix_first(confirmed: bool, timestamp: &str) {
    let (h, _api) = helix_for(Demo).await;
    let (_dir, pool) = database(Demo).await;
    let (_tx, stop) = watch::channel(false);
    let mut policy = Policy::default();
    let mut w = Worker::new(&h, "456", &pool, &mut policy, stop).without_offline_grace();
    let (mut end, _, _, ids) = quick_restart();
    end["metadata"]["message_timestamp"] = json!(timestamp);
    let at = crate::membership::timestamp("2025-01-01T10:30:00Z").unwrap();
    let sample = |id: &str, started_at| {
        Ok(Some(Stream {
            id: id.into(),
            started_at,
            viewers: 5,
        }))
    };
    w.observe(sample("789", at - 1_800_000)).await.unwrap();
    w.observe(sample("790", at)).await.unwrap();
    assert_eq!(w.stream, StreamState::Offline);
    if confirmed {
        w.observe(sample("790", at)).await.unwrap();
        assert!(matches!(&w.stream, StreamState::Live {id,..} if id == "790"));
    }
    w.dispatch(end.clone(), "s", &ids).await.unwrap();
    assert_eq!(w.stream, StreamState::Offline);
    let saved = StreamEnd::load(&mut pool.acquire().await.unwrap())
        .await
        .unwrap()
        .unwrap();
    assert!(
        saved.allows("790", at),
        "B must remain eligible after restart"
    );
    assert!(!saved.allows("789", at - 1_800_000));
    w.observe(sample("789", at - 1_800_000)).await.unwrap();
    assert_eq!(w.stream, StreamState::Offline);
    w.observe(sample("790", at)).await.unwrap();
    assert!(matches!(&w.stream, StreamState::Live {id,..} if id == "790"));
    w.dispatch(end.clone(), "s", &ids).await.unwrap();
    let mut end_b = end;
    end_b["metadata"]["message_id"] = json!("end-b");
    end_b["metadata"]["message_timestamp"] = json!("2025-01-01T11:00:00Z");
    w.dispatch(end_b, "s", &ids).await.unwrap();
    w.observe(sample("790", at)).await.unwrap();
    assert_eq!(w.stream, StreamState::Offline);
}

#[tokio::test]
async fn verified_streams_survive_restart_before_the_delayed_notice() {
    let (h, api) = helix_for(Demo).await;
    let (_dir, pool) = database(Demo).await;
    let (_tx, stop) = watch::channel(false);
    let mut policy = Policy::default();
    let (end, _, b, ids) = quick_restart();
    {
        let mut w = Worker::new(&h, "456", &pool, &mut policy, stop.clone());
        for data in [live(), live(), b.clone()] {
            streams(&api, data).await;
            w.refresh().await.unwrap();
        }
    }
    let mut restarted = Worker::new(&h, "456", &pool, &mut policy, stop).without_offline_grace();
    streams(&api, live()).await;
    restarted.refresh().await.unwrap();
    assert_eq!(restarted.stream, StreamState::Offline, "stale A after B");
    streams(&api, b.clone()).await;
    restarted.refresh().await.unwrap();
    restarted.dispatch(end, "s", &ids).await.unwrap();
    assert_eq!(restarted.stream, StreamState::Offline);
    streams(&api, b).await;
    restarted.refresh().await.unwrap();
    assert!(matches!(&restarted.stream, StreamState::Live {id,..} if id == "790"));
    let pending: String = sqlx::query_scalar(
        "SELECT value_json FROM application_settings WHERE key='suit_twitch_stream_pending'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    let items = serde_json::from_str::<Value>(&pending).unwrap();
    assert_eq!(items.as_array().unwrap().len(), 1);
    assert_eq!(items[0]["id"], "790");
}

#[tokio::test]
async fn missing_end_cannot_absorb_a_much_later_stop() {
    genuine_stop(true, "2025-01-01T11:00:00Z").await;
}

#[tokio::test]
async fn missing_end_expires_just_after_ten_minutes() {
    genuine_stop(true, "2025-01-01T10:40:00.001Z").await;
}

#[tokio::test]
async fn an_unambiguous_short_stream_stop_blocks_stale_helix() {
    genuine_stop(false, "2025-01-01T10:32:30Z").await;
}

async fn genuine_stop(missing_a: bool, timestamp: &str) {
    let (h, api) = helix_for(Demo).await;
    let (_dir, pool) = database(Demo).await;
    let (_tx, stop) = watch::channel(false);
    let mut policy = Policy::default();
    let mut w = Worker::new(&h, "456", &pool, &mut policy, stop).without_offline_grace();
    let (mut end, _, b, ids) = quick_restart();
    if missing_a {
        streams(&api, live()).await;
        w.refresh().await.unwrap();
    }
    streams(&api, b.clone()).await;
    w.refresh().await.unwrap();
    assert!(matches!(&w.stream, StreamState::Live {id,..} if id == "790"));
    end["metadata"]["message_id"] = json!("real-end-b");
    end["metadata"]["message_timestamp"] = json!(timestamp);
    w.dispatch(end, "s", &ids).await.unwrap();
    assert_eq!(w.stream, StreamState::Offline);
    let at = crate::membership::timestamp("2025-01-01T10:30:00Z").unwrap();
    let saved = StreamEnd::load(&mut pool.acquire().await.unwrap())
        .await
        .unwrap()
        .unwrap();
    assert!(
        !saved.allows("790", at),
        "B must remain closed after restart"
    );
    streams(&api, b).await;
    w.refresh().await.unwrap();
    assert_eq!(w.stream, StreamState::Offline);
}

#[tokio::test]
async fn offline_schedules_periodic_helix_poll_and_detects_live_without_stream_online() {
    let (h, api) = helix_for(Production).await;
    let (_dir, pool) = database(Production).await;
    let (_tx, stop) = watch::channel(false);
    let mut policy = Policy::default();
    let mut w = Worker::new(&h, "456", &pool, &mut policy, stop);
    streams(&api, json!({"data":[]})).await;
    let before = Instant::now();
    w.refresh().await.unwrap();
    let after = Instant::now();
    assert_eq!(w.stream, StreamState::Offline);
    let next = w
        .next_check
        .expect("offline must schedule a periodic Helix poll");
    assert!(next >= before + Duration::from_secs(10));
    assert!(next <= after + Duration::from_secs(15));

    // Going live is detected on the next Helix poll even with no stream.online notice.
    streams(&api, live()).await;
    w.check_helix_now().await.unwrap();
    assert!(matches!(&w.stream, StreamState::Live { id, .. } if id == "789"));
}

#[tokio::test]
async fn failed_eventsub_topics_are_non_fatal_and_preserve_live_and_raids() {
    let (h, api) = helix_for(Production).await;
    let (_dir, pool) = database(Production).await;
    let (tx, stop) = watch::channel(false);
    let (changes, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let (raid_done, raid_rx) = oneshot::channel();
    let mut policy = Policy {
        changes: Some(changes),
        ready: Some(raid_done),
        ..Policy::default()
    };
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("ws://{}/ws", listener.local_addr().unwrap());

    // Fail all 3 hype_train topics with 403 while keeping all other topics healthy.
    for (i, (kind, version)) in TOPICS.iter().enumerate() {
        let body = subscription(kind, version, "456", "degraded-session");
        let mock = Mock::given(method("POST"))
            .and(path("/eventsub/subscriptions"))
            .and(body_json(body.clone()))
            .and(header("Authorization", "Bearer fake-access"))
            .and(header("Client-Id", "testpublicclient"));
        if kind.starts_with("channel.hype_train.") {
            mock.respond_with(ResponseTemplate::new(403))
                .expect(1)
                .mount(&api)
                .await;
        } else {
            let mut response = body;
            response["id"] = json!(format!("sub-{i}"));
            response["status"] = json!("enabled");
            mock.respond_with(ResponseTemplate::new(202).set_body_json(json!({"data":[response]})))
                .expect(1)
                .mount(&api)
                .await;
        }
    }
    streams(&api, live()).await;

    let server = async {
        let mut ws = welcome(&listener, "degraded-session").await;
        assert_eq!(rx.recv().await, Some(StreamState::Unknown));
        assert!(matches!(rx.recv().await, Some(StreamState::Live { id, .. }) if id == "789"));
        // A raid event on the healthy channel.raid subscription must still arrive and commit.
        ws.send(text(notice(6, "degraded-session"))).await.unwrap();
        raid_rx.await.unwrap();
        tx.send(true).unwrap();
    };
    let worker = supervise(&h, "456", &pool, &mut policy, stop, &url);
    let ((), result) = timeout(Duration::from_secs(8), async {
        tokio::join!(server, worker)
    })
    .await
    .unwrap();
    result.unwrap();
    assert_eq!(policy.commits.len(), 1);
    let last_health = policy.health.last().expect("health reported");
    assert_eq!(last_health.eventsub, EventSubLink::Degraded);
    assert_eq!(last_health.failed_topics.len(), 3);
    assert!(
        last_health
            .failed_topics
            .iter()
            .all(|f| f.topic.starts_with("channel.hype_train.") && f.status == Some(403))
    );
}

#[tokio::test]
async fn unreachable_eventsub_ws_still_detects_already_live_stream_via_helix() {
    let (h, api) = helix_for(Production).await;
    let (_dir, pool) = database(Production).await;
    let (tx, stop) = watch::channel(false);
    let (changes, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let mut policy = Policy {
        changes: Some(changes),
        ..Policy::default()
    };
    // Bind and immediately drop so the port actively refuses connections.
    let closed_addr = {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        listener.local_addr().unwrap()
    };
    let unreachable_url = format!("ws://{closed_addr}/ws");
    streams(&api, live()).await;

    let driver = async {
        assert_eq!(rx.recv().await, Some(StreamState::Unknown));
        assert!(matches!(rx.recv().await, Some(StreamState::Live { id, .. }) if id == "789"));
        tx.send(true).unwrap();
    };
    let worker = supervise(&h, "456", &pool, &mut policy, stop, &unreachable_url);
    let ((), result) = timeout(Duration::from_secs(8), async {
        tokio::join!(driver, worker)
    })
    .await
    .unwrap();
    result.unwrap();
    assert!(
        policy
            .health
            .iter()
            .any(|h| h.eventsub == EventSubLink::Unavailable)
    );
}

#[tokio::test]
async fn repeated_helix_live_confirmations_expire_stale_offline_veto_and_prune_pending() {
    let (h, api) = helix_for(Production).await;
    let (_dir, pool) = database(Production).await;
    let (_tx, stop) = watch::channel(false);
    let mut policy = Policy::default();
    let mut w = Worker::new(&h, "456", &pool, &mut policy, stop).without_offline_grace();
    let (mut end, _, b, ids) = quick_restart();

    // Seed an older stream + a real stop timestamped after B started, then remove
    // suit_twitch_stream_end so StreamEnd falls back to strict `started_at > sent_at` veto.
    streams(&api, live()).await;
    w.refresh().await.unwrap();
    end["metadata"]["message_id"] = json!("late-offline-veto");
    end["metadata"]["message_timestamp"] = json!("2025-01-01T10:35:00Z");
    w.dispatch(end, "s", &ids).await.unwrap();
    sqlx::query("DELETE FROM application_settings WHERE key='suit_twitch_stream_end'")
        .execute(&pool)
        .await
        .unwrap();
    // Reload the strict fallback veto (simulating restart with an unattributed offline receipt).
    let mut conn = pool.acquire().await.unwrap();
    w.end = StreamEnd::load(&mut conn).await.unwrap();
    drop(conn);

    // Confirmations 1 and 2 remain Offline to absorb brief Helix cache lag.
    for _ in 0..2 {
        streams(&api, b.clone()).await;
        w.check_helix_now().await.unwrap();
        assert_eq!(w.stream, StreamState::Offline);
        assert!(w.next_check.is_some());
    }

    // 3rd consecutive Helix confirmation of the exact same stream expires the veto.
    streams(&api, b).await;
    w.check_helix_now().await.unwrap();
    assert!(matches!(&w.stream, StreamState::Live { id, .. } if id == "790"));

    // Pending identities are pruned cleanly to the authoritative live stream.
    let pending: String = sqlx::query_scalar(
        "SELECT value_json FROM application_settings WHERE key='suit_twitch_stream_pending'",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    let items = serde_json::from_str::<Value>(&pending).unwrap();
    assert_eq!(items.as_array().unwrap().len(), 1);
    assert_eq!(items[0]["id"], "790");
}

#[tokio::test]
async fn transient_offline_during_grace_keeps_live_and_recovery_continues_same_observation() {
    let (h, api) = helix_for(Production).await;
    let (_dir, pool) = database(Production).await;
    let (_tx, stop) = watch::channel(false);
    let mut policy = Policy::default();
    // Default Worker::new enforces OFFLINE_GRACE_CONFIRMATIONS = 3.
    let mut w = Worker::new(&h, "456", &pool, &mut policy, stop);
    let ids = Registry::from([("sub-11".into(), "stream.offline")]);

    streams(&api, live()).await;
    w.refresh().await.unwrap();
    let initial_live = w.stream.clone();
    assert!(matches!(initial_live, StreamState::Live { .. }));

    // 1st and 2nd transient offline Helix reads stay Live on the exact same observation.
    for _ in 0..2 {
        let before = Instant::now();
        streams(&api, json!({"data":[]})).await;
        w.check_helix_now().await.unwrap();
        let after = Instant::now();
        assert_eq!(
            w.stream, initial_live,
            "transient offline must not close live"
        );
        let next = w.next_check.expect("grace schedules fast re-check");
        assert!(next >= before + Duration::from_secs(10));
        assert!(next <= after + Duration::from_secs(15));
    }

    // Stream recovers within grace: stays Live with the same verified_at and resets grace strikes.
    streams(&api, live()).await;
    w.check_helix_now().await.unwrap();
    assert_eq!(w.stream, initial_live);
    assert_eq!(w.offline_strikes, 0);
    assert_eq!(
        w.effects.states.len(),
        1,
        "no Offline or new Live generation emitted during transient grace"
    );

    // A transient EventSub stream.offline notice followed by 1 offline check also stays Live
    // if Helix confirms live again before grace expires.
    let mut end = notice(11, "s");
    end["metadata"]["message_id"] = json!("transient-end");
    w.dispatch(end, "s", &ids).await.unwrap();
    assert_eq!(w.stream, initial_live);
    streams(&api, json!({"data":[]})).await;
    w.check_helix_now().await.unwrap();
    assert_eq!(w.stream, initial_live);
    streams(&api, live()).await;
    w.check_helix_now().await.unwrap();
    assert_eq!(w.stream, initial_live);
    assert_eq!(w.offline_strikes, 0);
    assert_eq!(w.effects.states.len(), 1);
}

#[tokio::test]
async fn sustained_offline_after_grace_closes_live_and_schedules_fast_poll() {
    let (h, api) = helix_for(Production).await;
    let (_dir, pool) = database(Production).await;
    let (_tx, stop) = watch::channel(false);
    let mut policy = Policy::default();
    let mut w = Worker::new(&h, "456", &pool, &mut policy, stop);

    streams(&api, live()).await;
    w.refresh().await.unwrap();
    assert!(matches!(w.stream, StreamState::Live { .. }));

    // First 2 offline checks remain in grace (still Live).
    for _ in 0..2 {
        streams(&api, json!({"data":[]})).await;
        w.check_helix_now().await.unwrap();
        assert!(matches!(w.stream, StreamState::Live { .. }));
    }

    // 3rd consecutive offline check confirms sustained offline and closes the gate.
    let before = Instant::now();
    streams(&api, json!({"data":[]})).await;
    w.check_helix_now().await.unwrap();
    let after = Instant::now();
    assert_eq!(w.stream, StreamState::Offline);
    let next = w.next_check.expect("offline schedules 15s Helix poll");
    assert!(next >= before + Duration::from_secs(10));
    assert!(next <= after + Duration::from_secs(15));

    // Also verify transient 503 errors keep Live for 2 checks and clear on the 3rd.
    let mut b = live();
    b["data"][0]["id"] = json!("791");
    b["data"][0]["started_at"] = json!("2025-01-01T12:00:00Z");
    streams(&api, b).await;
    w.check_helix_now().await.unwrap();
    assert!(matches!(&w.stream, StreamState::Live { id, .. } if id == "791"));
    for _ in 0..2 {
        w.observe(Err(
            Error::internal("helix 503").with_details(json!({"status": 503}))
        ))
        .await
        .unwrap();
        assert!(matches!(&w.stream, StreamState::Live { id, .. } if id == "791"));
    }
    w.observe(Err(
        Error::internal("helix 503").with_details(json!({"status": 503}))
    ))
    .await
    .unwrap();
    assert_eq!(w.stream, StreamState::Unknown);
}

#[tokio::test]
async fn ws_reconnect_while_live_preserves_observation_when_helix_confirms_live() {
    let (h, api) = helix_for(Production).await;
    let (_dir, pool) = database(Production).await;
    let (tx, stop) = watch::channel(false);
    let (changes, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let mut policy = Policy {
        changes: Some(changes),
        ..Policy::default()
    };
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("ws://{}/ws", listener.local_addr().unwrap());
    mock_subscriptions(&api, "s1").await;
    mock_subscriptions(&api, "s2").await;
    streams(&api, live()).await;
    streams(&api, live()).await;

    let server = async {
        let mut ws1 = welcome(&listener, "s1").await;
        assert_eq!(rx.recv().await, Some(StreamState::Unknown));
        assert!(matches!(rx.recv().await, Some(StreamState::Live { id, .. }) if id == "789"));
        // Drop the WebSocket while live: grace must NOT close the live interval before reconnect.
        ws1.close(None).await.unwrap();
        let _ws2 = welcome(&listener, "s2").await;
        tokio::time::sleep(Duration::from_millis(150)).await;
        tx.send(true).unwrap();
    };
    let worker = supervise(&h, "456", &pool, &mut policy, stop, &url);
    let ((), result) = timeout(Duration::from_secs(8), async {
        tokio::join!(server, worker)
    })
    .await
    .unwrap();
    result.unwrap();
    // Only Unknown (startup), Live (unchanged across WS reconnect), Unknown (shutdown).
    assert!(matches!(
        policy.states.as_slice(),
        [
            StreamState::Unknown,
            StreamState::Live { id, .. },
            StreamState::Unknown
        ] if id == "789"
    ));
}

#[tokio::test]
async fn channel_raid_accepts_empty_from_broadcaster_condition_and_rejects_foreign_from() {
    let (h, api) = helix_for(Production).await;
    let (_dir, pool) = database(Production).await;
    let (tx, stop) = watch::channel(false);
    let (changes, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let (raid_done, raid_rx) = oneshot::channel();
    let mut policy = Policy {
        changes: Some(changes),
        ready: Some(raid_done),
        ..Policy::default()
    };
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("ws://{}/ws", listener.local_addr().unwrap());

    // Real Twitch echoes `"from_broadcaster_user_id": ""` in `channel.raid` subscription
    // responses and notifications even when subscribed with only `to_broadcaster_user_id`.
    for (i, (kind, version)) in TOPICS.iter().enumerate() {
        let body = subscription(kind, version, "456", "raid-session");
        let mut response = body.clone();
        response["id"] = json!(format!("sub-{i}"));
        response["status"] = json!("enabled");
        if *kind == "channel.raid" {
            response["condition"] =
                json!({"from_broadcaster_user_id": "", "to_broadcaster_user_id": "456"});
        }
        Mock::given(method("POST"))
            .and(path("/eventsub/subscriptions"))
            .and(body_json(body))
            .and(header("Authorization", "Bearer fake-access"))
            .and(header("Client-Id", "testpublicclient"))
            .respond_with(ResponseTemplate::new(202).set_body_json(json!({"data":[response]})))
            .expect(1)
            .mount(&api)
            .await;
    }
    streams(&api, live()).await;

    let server = async {
        let mut ws = welcome(&listener, "raid-session").await;
        assert_eq!(rx.recv().await, Some(StreamState::Unknown));
        assert!(matches!(rx.recv().await, Some(StreamState::Live { id, .. }) if id == "789"));
        let mut raid = notice(6, "raid-session");
        raid["payload"]["subscription"]["condition"] =
            json!({"from_broadcaster_user_id": "", "to_broadcaster_user_id": "456"});
        ws.send(text(raid)).await.unwrap();
        raid_rx.await.unwrap();
        tx.send(true).unwrap();
    };
    let worker = supervise(&h, "456", &pool, &mut policy, stop, &url);
    let ((), result) = timeout(Duration::from_secs(8), async {
        tokio::join!(server, worker)
    })
    .await
    .unwrap();
    result.unwrap();
    assert_eq!(policy.commits.len(), 1);
    let last_health = policy.health.last().expect("health reported");
    assert_eq!(last_health.eventsub, EventSubLink::Connected);
    assert!(last_health.failed_topics.is_empty());

    // A non-empty unexpected `from_broadcaster_user_id` must still fail with `eventsub_condition`
    // while null is accepted.
    let expected = subscription("channel.raid", "1", "456", "raid-session");
    let mut with_null = expected.clone();
    with_null["id"] = json!("sub-null");
    with_null["status"] = json!("enabled");
    with_null["condition"] =
        json!({"from_broadcaster_user_id": null, "to_broadcaster_user_id": "456"});
    assert_eq!(
        check_subscription(&with_null, &expected).unwrap(),
        "sub-null"
    );

    let mut with_foreign = with_null;
    with_foreign["condition"] =
        json!({"from_broadcaster_user_id": "999", "to_broadcaster_user_id": "456"});
    let err = check_subscription(&with_foreign, &expected).unwrap_err();
    assert_eq!(err.code, ErrorCode::IntegrityError);
    assert_eq!(
        err.details.as_ref().and_then(|d| d["reason"].as_str()),
        Some("eventsub_condition")
    );
}
