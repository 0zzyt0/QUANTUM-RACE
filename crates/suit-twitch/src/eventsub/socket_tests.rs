use super::super::tests::{Policy, message, notice};
use super::*;
use crate::fixtures::{database, helix_for};
use serde_json::json;
use suit_core::DataEnvironment::{self, Demo, Production};
use tokio::{net::TcpListener, sync::oneshot};
use tokio_tungstenite::accept_async;
use wiremock::{
    Mock, ResponseTemplate,
    matchers::{body_json, header, method, path},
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
    for (i, (kind, version)) in TOPICS.iter().enumerate() {
        let body = subscription(kind, version, "456", "session");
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
            .mount(&api)
            .await;
    }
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
    let mut worker = Worker {
        environment,
        channel: "456",
        pool: &pool,
        effects: &mut policy,
        stop,
    };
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
