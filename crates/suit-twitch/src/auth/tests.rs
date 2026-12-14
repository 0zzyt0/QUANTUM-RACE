use super::*;
use serde_json::{Value, json};
use wiremock::{
    Mock, MockServer, ResponseTemplate,
    matchers::{body_string_contains, header, method, path},
};

const CLIENT: &str = "testpublicclient";
const BOT: Role = Role::Bot;

async fn fixture() -> (Session, MockServer) {
    let server = MockServer::start().await;
    let mut auth = Session::load(
        CLIENT,
        "pilot",
        "bot",
        Vault::Memory {
            data: None,
            fail: false,
        },
    )
    .await
    .unwrap();
    auth.oauth.base = server.uri();
    (auth, server)
}

async fn reply(s: &MockServer, endpoint: &'static str, status: u16, body: Value) {
    Mock::given(path(endpoint))
        .respond_with(ResponseTemplate::new(status).set_body_json(body))
        .up_to_n_times(1)
        .expect(1)
        .mount(s)
        .await;
}

fn grant() -> Value {
    json!({"device_code":"private-code","user_code":"SHOW-123","interval":1,"expires_in":300,
        "verification_uri":"https://untrusted.invalid"})
}

fn tokens() -> Value {
    json!({"access_token":"fake-access","refresh_token":"fake-refresh","token_type":"bearer","expires_in":3600})
}

fn identity() -> Value {
    json!({"client_id":CLIENT,"login":"bot","user_id":"123","scopes":BOT.scopes(),"expires_in":7200})
}

async fn start(auth: &mut Session, s: &MockServer) -> Activation {
    reply(s, "/device", 200, grant()).await;
    auth.begin(BOT).await.unwrap()
}

async fn poll_now(auth: &mut Session) -> Result<Poll> {
    auth.pending[1].as_mut().unwrap().next = Instant::now();
    auth.poll(BOT).await
}

async fn login(auth: &mut Session, s: &MockServer, v: Value) -> Result<Poll> {
    start(auth, s).await;
    reply(s, "/token", 200, tokens()).await;
    reply(s, "/validate", 200, v).await;
    poll_now(auth).await
}

#[tokio::test]
async fn respects_poll_floor_rate_limit_and_cancel() {
    let (mut auth, s) = fixture().await;
    let ui = start(&mut auth, &s).await;
    assert_eq!(
        ui.url,
        "https://www.twitch.tv/activate?public=true&device-code=SHOW-123"
    );
    assert_eq!(ui.poll_after, Duration::from_secs(5));
    assert!(matches!(auth.begin(BOT).await, Err(Error::Busy)));
    assert!(matches!(auth.poll(BOT).await, Ok(Poll::Wait(_))));
    assert_eq!(s.received_requests().await.unwrap().len(), 1);
    reply(
        &s,
        "/token",
        400,
        json!({"message":"authorization_pending"}),
    )
    .await;
    assert!(matches!(poll_now(&mut auth).await, Ok(Poll::Wait(_))));
    reply(&s, "/token", 429, json!({})).await;
    assert!(matches!(poll_now(&mut auth).await,Ok(Poll::Wait(d)) if d>Duration::from_secs(9)));
    auth.cancel(BOT).await;
    assert_eq!(auth.poll(BOT).await, Err(Error::Disconnected));
}

#[tokio::test]
async fn expires_locally_before_sending() {
    let (mut auth, s) = fixture().await;
    start(&mut auth, &s).await;
    auth.pending[1].as_mut().unwrap().deadline = Instant::now();
    assert_eq!(auth.poll(BOT).await, Err(Error::Expired));
    assert_eq!(s.received_requests().await.unwrap().len(), 1);
}

#[tokio::test]
async fn public_client_uses_form_and_distinct_scopes() {
    let (mut auth, s) = fixture().await;
    login(&mut auth, &s, identity()).await.unwrap();
    reply(&s, "/device", 200, grant()).await;
    auth.begin(Role::Broadcaster).await.unwrap();
    let seen = s.received_requests().await.unwrap();
    for r in &seen {
        assert!(!String::from_utf8_lossy(&r.body).contains("client_secret"));
        assert!(r.url.query().is_none());
    }
    assert!(String::from_utf8_lossy(&seen[0].body).contains("chat%3Aedit"));
    assert!(String::from_utf8_lossy(&seen[1].body).contains("device_code=private-code"));
    assert_eq!(seen[2].headers["authorization"], "OAuth fake-access");
    let channel = String::from_utf8_lossy(&seen[3].body);
    assert!(channel.contains("moderator%3Aread%3Afollowers") && !channel.contains("chat%3Aedit"));
    assert_eq!(auth.access(BOT).await.unwrap().bearer(), "fake-access");
    assert!(matches!(
        auth.access(Role::Broadcaster).await,
        Err(Error::Disconnected)
    ));
}

#[tokio::test]
async fn rejects_client_identity_scope_and_role_mismatch() {
    let (mut auth, s) = fixture().await;
    for (field, wrong) in [
        ("client_id", json!("different")),
        ("user_id", json!("0")),
        ("login", json!("other")),
        ("scopes", json!(["chat:read"])),
    ] {
        let mut v = identity();
        v[field] = wrong;
        assert_eq!(login(&mut auth, &s, v).await, Err(Error::Denied));
        assert!(auth.accounts[1].tokens.is_none());
    }
    auth.accounts[0].pin = Some("123".to_owned());
    assert_eq!(login(&mut auth, &s, identity()).await, Err(Error::Denied));
}

#[tokio::test]
async fn pin_survives_disconnect_and_allows_rename_only() {
    let (mut auth, s) = fixture().await;
    login(&mut auth, &s, identity()).await.unwrap();
    reply(&s, "/revoke", 503, json!({})).await;
    assert_eq!(auth.disconnect(BOT).await, Err(Error::RevokeFailed));
    let mut restored = Session::load(CLIENT, "pilot", "bot", auth.vault)
        .await
        .unwrap();
    restored.oauth.base = s.uri();
    assert!(matches!(
        restored.access(BOT).await,
        Err(Error::Disconnected)
    ));
    let mut v = identity();
    v["user_id"] = json!("987");
    assert_eq!(login(&mut restored, &s, v).await, Err(Error::Denied));
    let mut v = identity();
    v["login"] = json!("renamed");
    assert!(
        matches!(login(&mut restored,&s,v).await,Ok(Poll::Connected(id)) if id.login=="renamed")
    );
}

#[tokio::test]
async fn startup_revalidates_and_rotates_once_then_rechecks_before_an_hour() {
    let (mut auth, s) = fixture().await;
    login(&mut auth, &s, identity()).await.unwrap();
    let mut restored = Session::load(CLIENT, "pilot", "bot", auth.vault)
        .await
        .unwrap();
    restored.oauth.base = s.uri();
    reply(&s, "/validate", 401, json!({})).await;
    let mut next = tokens();
    next["access_token"] = json!("rotated");
    next["refresh_token"] = json!("new-refresh");
    Mock::given(method("POST"))
        .and(path("/token"))
        .and(body_string_contains("refresh_token=fake-refresh"))
        .respond_with(ResponseTemplate::new(200).set_body_json(next))
        .expect(1)
        .mount(&s)
        .await;
    Mock::given(path("/validate"))
        .and(header("authorization", "OAuth rotated"))
        .respond_with(ResponseTemplate::new(200).set_body_json(identity()))
        .expect(2)
        .mount(&s)
        .await;
    for _ in 0..2 {
        assert_eq!(restored.access(BOT).await.unwrap().bearer(), "rotated");
    }
    assert!(
        restored.verified[1].as_ref().unwrap().check_at
            <= Instant::now() + Duration::from_secs(3300)
    );
    restored.verified[1].as_mut().unwrap().check_at = Instant::now();
    assert_eq!(restored.access(BOT).await.unwrap().bearer(), "rotated");
    let stored = Session::load(CLIENT, "pilot", "bot", restored.vault)
        .await
        .unwrap();
    assert_eq!(
        stored.accounts[1].tokens.as_ref().unwrap().refresh_token,
        "new-refresh"
    );
}

#[tokio::test]
async fn no_cached_access_after_network_gap_or_invalid_refresh() {
    let (mut auth, s) = fixture().await;
    login(&mut auth, &s, identity()).await.unwrap();
    auth.invalidate(BOT);
    reply(&s, "/validate", 500, json!({})).await;
    assert!(matches!(auth.access(BOT).await, Err(Error::Network)));
    reply(&s, "/validate", 401, json!({})).await;
    reply(&s, "/token", 400, json!({})).await;
    assert!(matches!(auth.access(BOT).await, Err(Error::Unauthorized)));
    assert!(matches!(auth.access(BOT).await, Err(Error::Disconnected)));
    assert_eq!(auth.accounts[1].pin.as_deref(), Some("123"));
}

#[tokio::test]
async fn bad_storage_fails_closed() {
    let (mut auth, s) = fixture().await;
    auth.vault = Vault::Memory {
        data: None,
        fail: true,
    };
    assert_eq!(login(&mut auth, &s, identity()).await, Err(Error::Storage));
    assert!(matches!(auth.access(BOT).await, Err(Error::Storage)));
    let corrupt = Vault::Memory {
        data: Some(b"broken".to_vec()),
        fail: false,
    };
    assert!(matches!(
        Session::load(CLIENT, "pilot", "bot", corrupt).await,
        Err(Error::Storage)
    ));
}

#[tokio::test]
async fn limits_provider_payload_and_refuses_redirects_and_invalid_tokens() {
    let (mut auth, s) = fixture().await;
    reply(&s, "/device", 200, json!({"bad":"x".repeat(65536)})).await;
    assert!(matches!(auth.begin(BOT).await, Err(Error::InvalidResponse)));
    Mock::given(path("/device"))
        .respond_with(
            ResponseTemplate::new(307)
                .insert_header("location", format!("{}/other", s.uri()).as_str()),
        )
        .up_to_n_times(1)
        .expect(1)
        .mount(&s)
        .await;
    assert!(matches!(auth.begin(BOT).await, Err(Error::Network)));
    assert_eq!(s.received_requests().await.unwrap().len(), 2);
    start(&mut auth, &s).await;
    let mut bad = tokens();
    bad["access_token"] = json!("bad\nheader");
    reply(&s, "/token", 200, bad).await;
    assert_eq!(poll_now(&mut auth).await, Err(Error::InvalidResponse));
}

#[tokio::test]
async fn rotation_cannot_change_the_bound_account() {
    let (mut auth, s) = fixture().await;
    login(&mut auth, &s, identity()).await.unwrap();
    auth.invalidate(BOT);
    reply(&s, "/validate", 401, json!({})).await;
    reply(&s, "/token", 200, tokens()).await;
    let mut switched = identity();
    switched["user_id"] = json!("789");
    reply(&s, "/validate", 200, switched).await;
    assert!(matches!(auth.access(BOT).await, Err(Error::Denied)));
    let mut restored = Session::load(CLIENT, "pilot", "bot", auth.vault)
        .await
        .unwrap();
    assert!(matches!(
        restored.access(BOT).await,
        Err(Error::Disconnected)
    ));
    assert_eq!(restored.accounts[1].pin.as_deref(), Some("123"));
}

#[tokio::test]
async fn rejects_unpinned_credentials_and_duplicate_account_ids() {
    for record in [
        json!([{"pin":"10"},{"pin":"10"}]),
        json!([{},{"tokens":{"access_token":"fake","refresh_token":"fake"}}]),
    ] {
        let vault = Vault::Memory {
            data: Some(serde_json::to_vec(&record).unwrap()),
            fail: false,
        };
        assert!(matches!(
            Session::load(CLIENT, "pilot", "bot", vault).await,
            Err(Error::Storage)
        ));
    }
}

#[tokio::test]
async fn denial_ends_polling_without_leaking_provider_text() {
    let (mut auth, s) = fixture().await;
    start(&mut auth, &s).await;
    reply(
        &s,
        "/token",
        400,
        json!({"message":"sensitive provider text"}),
    )
    .await;
    assert_eq!(poll_now(&mut auth).await, Err(Error::Denied));
    assert_eq!(auth.poll(BOT).await, Err(Error::Disconnected));
}

#[tokio::test]
async fn broadcaster_and_bot_remain_independent() {
    let (mut auth, s) = fixture().await;
    login(&mut auth, &s, identity()).await.unwrap();
    let role = Role::Broadcaster;
    reply(&s, "/device", 200, grant()).await;
    auth.begin(role).await.unwrap();
    auth.pending[0].as_mut().unwrap().next = Instant::now();
    let mut channel = tokens();
    channel["access_token"] = json!("channel-access");
    reply(&s, "/token", 200, channel).await;
    reply(&s, "/validate", 200, json!({"client_id":CLIENT,"login":"pilot","user_id":"456","scopes":role.scopes(),"expires_in":900})).await;
    assert!(matches!(auth.poll(role).await,Ok(Poll::Connected(id)) if id.login=="pilot"));
    reply(&s, "/revoke", 200, json!({})).await;
    auth.disconnect(BOT).await.unwrap();
    assert_eq!(auth.access(role).await.unwrap().bearer(), "channel-access");
    assert!(matches!(auth.access(BOT).await, Err(Error::Disconnected)));
}

#[tokio::test]
async fn concurrent_consumers_rotate_once_and_ignore_late_401() {
    let (mut session, s) = fixture().await;
    login(&mut session, &s, identity()).await.unwrap();
    let service = TwitchAuth::start(session);
    let rejected = service.bot_token().await.unwrap();
    let late = service.bot_token().await.unwrap();
    assert_eq!(rejected.identity().user_id, "123");
    reply(&s, "/validate", 401, json!({})).await;
    let mut next = tokens();
    next["access_token"] = json!("next");
    next["refresh_token"] = json!("next-refresh");
    reply(&s, "/token", 200, next).await;
    reply(&s, "/validate", 200, identity()).await;
    service.invalidate(rejected).await.unwrap();
    let (a, b) = tokio::join!(service.bot_token(), service.bot_token());
    assert_eq!(a.unwrap().bearer(), "next");
    assert_eq!(b.unwrap().bearer(), "next");
    service.invalidate(late).await.unwrap();
    assert_eq!(service.bot_token().await.unwrap().bearer(), "next");
    assert_eq!(s.received_requests().await.unwrap().len(), 6);
    service.shutdown().await.unwrap();
    assert!(service.bot_token().await.is_err());
}

#[tokio::test]
async fn service_keeps_shared_errors_free_of_credentials_and_provider_text() {
    let (mut session, s) = fixture().await;
    start(&mut session, &s).await;
    session.pending[1].as_mut().unwrap().next = Instant::now();
    reply(
        &s,
        "/token",
        400,
        json!({"message":"DO NOT FORWARD fake-access"}),
    )
    .await;
    let service = TwitchAuth::start(session);
    let err = service.poll(BOT).await.unwrap_err();
    assert_eq!(err.code, suit_core::ErrorCode::InvalidStateTransition);
    assert_eq!(err.details, Some(json!({"twitchAuth":"DENIED"})));
    let encoded = serde_json::to_string(&err).unwrap();
    for secret in ["DO NOT FORWARD", "fake-access", "private-code", "SHOW-123"] {
        assert!(!encoded.contains(secret));
    }
    let missing = service.broadcaster_token().await.err().unwrap();
    assert_eq!(missing.details, Some(json!({"twitchAuth":"DISCONNECTED"})));
    service.shutdown().await.unwrap();
}

#[tokio::test]
async fn service_rechecks_loaded_broadcaster_before_use() {
    let (mut session, s) = fixture().await;
    session.accounts[0] = Account {
        pin: Some("456".into()),
        tokens: Some(serde_json::from_value(tokens()).unwrap()),
    };
    reply(
        &s,
        "/validate",
        200,
        json!({"client_id":CLIENT,"login":"pilot","user_id":"456",
        "scopes":Role::Broadcaster.scopes(),"expires_in":900}),
    )
    .await;
    let service = TwitchAuth::start(session);
    let token = service.broadcaster_token().await.unwrap();
    assert_eq!(token.identity().login, "pilot");
    assert!(service.bot_token().await.is_err());
    service.shutdown().await.unwrap();
}

#[tokio::test]
async fn dropping_a_consumer_does_not_cancel_queued_rotation() {
    let (mut session, s) = fixture().await;
    login(&mut session, &s, identity()).await.unwrap();
    let service = TwitchAuth::start(session);
    let rejected = service.bot_token().await.unwrap();
    reply(&s, "/validate", 401, json!({})).await;
    let mut next = tokens();
    next["access_token"] = json!("replacement");
    next["refresh_token"] = json!("replacement-refresh");
    reply(&s, "/token", 200, next).await;
    reply(&s, "/validate", 200, identity()).await;
    service.invalidate(rejected).await.unwrap();
    // Poll once on the current thread to enqueue, then abandon the receiver.
    tokio::select! {
        biased;
        _ = service.bot_token() => panic!("a network round trip must yield"),
        _ = std::future::ready(()) => {}
    }
    // A shutdown barrier waits for the pending operation without requesting
    // another token. The mock expects both validation calls and one refresh.
    service.shutdown().await.unwrap();
    s.verify().await;
}

async fn interrupted_pairing(auth: &mut Session, s: &MockServer) {
    start(auth, s).await;
    reply(s, "/token", 200, tokens()).await;
    reply(s, "/validate", 503, json!({})).await;
    assert!(matches!(poll_now(auth).await, Ok(Poll::Wait(d)) if d > Duration::from_secs(9)));
}

async fn expect_revoke(s: &MockServer, status: u16) {
    Mock::given(method("POST"))
        .and(path("/revoke"))
        .and(body_string_contains("token=fake-access"))
        .and(body_string_contains("client_id=testpublicclient"))
        .respond_with(ResponseTemplate::new(status))
        .expect(1)
        .mount(s)
        .await;
}

#[tokio::test]
async fn validation_retries_without_reusing_the_device_code_or_saving_early() {
    let (mut auth, s) = fixture().await;
    interrupted_pairing(&mut auth, &s).await;
    assert!(matches!(auth.access(BOT).await, Err(Error::Disconnected)));
    assert!(matches!(auth.begin(BOT).await, Err(Error::Busy)));
    assert!(matches!(auth.poll(BOT).await, Ok(Poll::Wait(_))));
    assert!(auth.vault.load().await.unwrap().is_none());
    assert!(auth.accounts[1].pin.is_none());
    assert_eq!(s.received_requests().await.unwrap().len(), 3);
    reply(&s, "/validate", 502, json!({})).await;
    assert!(matches!(poll_now(&mut auth).await, Ok(Poll::Wait(d)) if d > Duration::from_secs(14)));
    reply(&s, "/validate", 200, identity()).await;
    assert!(matches!(poll_now(&mut auth).await, Ok(Poll::Connected(id)) if id.user_id == "123"));
    assert_eq!(auth.access(BOT).await.unwrap().bearer(), "fake-access");
    assert!(auth.vault.load().await.unwrap().is_some());
    let requests = s.received_requests().await.unwrap();
    assert_eq!(
        requests.iter().filter(|r| r.url.path() == "/token").count(),
        1
    );
}

#[tokio::test]
async fn wrong_account_is_revoked_even_when_denied_after_a_retry() {
    for status in [200, 503] {
        let (mut auth, s) = fixture().await;
        interrupted_pairing(&mut auth, &s).await;
        expect_revoke(&s, status).await;
        let mut wrong = identity();
        wrong["login"] = json!("wrong");
        reply(&s, "/validate", 200, wrong).await;
        assert_eq!(poll_now(&mut auth).await, Err(Error::Denied));
        assert_eq!(auth.poll(BOT).await, Err(Error::Disconnected));
        assert!(auth.vault.load().await.unwrap().is_none());
        assert!(auth.accounts[1].pin.is_none());
    }
}

#[tokio::test]
async fn abandoned_grants_are_revoked_once_on_cancel_expiry_or_shutdown() {
    for action in ["cancel", "poll", "timer", "shutdown", "replace"] {
        let (mut auth, s) = fixture().await;
        interrupted_pairing(&mut auth, &s).await;
        expect_revoke(&s, 200).await;
        match action {
            "cancel" => {
                auth.cancel(BOT).await;
                assert_eq!(auth.poll(BOT).await, Err(Error::Disconnected));
            }
            "shutdown" => {
                TwitchAuth::start(auth).shutdown().await.unwrap();
                s.verify().await;
                continue;
            }
            _ => {
                auth.pending[1].as_mut().unwrap().deadline = Instant::now();
                match action {
                    "timer" => auth.expire(BOT).await,
                    "replace" => {
                        start(&mut auth, &s).await;
                        auth.cancel(BOT).await;
                        continue;
                    }
                    _ => {}
                }
                assert_eq!(auth.poll(BOT).await, Err(Error::Expired));
            }
        }
        assert!(auth.vault.load().await.unwrap().is_none());
        auth.cancel(BOT).await;
    }
}

mod whispers {
    use super::*;
    use crate::helix::{Helix, WhisperOutcome};
    use wiremock::matchers::{body_json, query_param};

    async fn client() -> (Helix<TwitchAuth>, TwitchAuth, MockServer) {
        let (mut session, s) = fixture().await;
        login(&mut session, &s, identity()).await.unwrap();
        let auth = TwitchAuth::start(session);
        let mut helix = Helix::new(CLIENT, auth.clone()).unwrap();
        helix.mock_url = format!("{}/helix/whispers", s.uri());
        (helix, auth, s)
    }

    #[tokio::test]
    async fn sends_as_the_verified_bot_with_private_text_in_the_body_only() {
        let (helix, auth, s) = client().await;
        let message = "🪐".repeat(500);
        Mock::given(method("POST"))
            .and(path("/helix/whispers"))
            .and(header("Client-Id", CLIENT))
            .and(header("Authorization", "Bearer fake-access"))
            .and(header("Content-Type", "application/json"))
            .and(query_param("from_user_id", "123"))
            .and(query_param("to_user_id", "456"))
            .and(body_json(json!({"message":message})))
            .respond_with(ResponseTemplate::new(204))
            .expect(1)
            .mount(&s)
            .await;
        assert_eq!(
            helix.send_whisper("456", &message).await.unwrap(),
            WhisperOutcome::Accepted
        );
        let requests = s.received_requests().await.unwrap();
        assert_eq!(
            requests.last().unwrap().url.query(),
            Some("from_user_id=123&to_user_id=456")
        );
        auth.shutdown().await.unwrap();
    }

    #[tokio::test]
    async fn rejects_invalid_and_self_recipients_or_unsafe_lengths_locally() {
        let (helix, auth, s) = client().await;
        for to in ["", "0", "0123", "123", "456&from_user_id=42", "name"] {
            let error = helix.send_whisper(to, "private").await.unwrap_err();
            assert_eq!(error.code, suit_core::ErrorCode::InvalidArgument);
            assert!(!format!("{error:?}").contains("private"));
        }
        for text in ["  ", &"🪐".repeat(501)] {
            assert!(helix.send_whisper("456", text).await.is_err());
        }
        assert_eq!(s.received_requests().await.unwrap().len(), 3);
        auth.shutdown().await.unwrap();
    }

    #[tokio::test]
    async fn unauthorized_invalidates_bot_and_does_not_resend() {
        let (helix, auth, s) = client().await;
        // The actor's initial tick can revalidate immediately after the 401.
        // Have the one expected response ready before triggering invalidation.
        reply(&s, "/validate", 200, identity()).await;
        reply(&s, "/helix/whispers", 401, json!({"message":"sensitive"})).await;
        assert_eq!(
            helix.send_whisper("456", "test").await.unwrap(),
            WhisperOutcome::Unauthorized
        );
        let _ = auth.bot_token().await.unwrap();
        let requests = s.received_requests().await.unwrap();
        assert_eq!(requests.len(), 5);
        assert_eq!(
            requests
                .iter()
                .filter(|r| r.url.path() == "/helix/whispers")
                .count(),
            1
        );
        auth.shutdown().await.unwrap();
    }

    #[tokio::test]
    async fn server_cooldown_applies_to_concurrent_callers() {
        let (helix, auth, s) = client().await;
        Mock::given(path("/helix/whispers"))
            .respond_with(ResponseTemplate::new(429).insert_header("Retry-After", "90"))
            .expect(1)
            .mount(&s)
            .await;
        let (one, two) = tokio::join!(
            helix.send_whisper("456", "one"),
            helix.send_whisper("789", "two")
        );
        for result in [one, two] {
            assert!(
                matches!(result.unwrap(), WhisperOutcome::RateLimited {retry_after} if retry_after > Duration::from_secs(80) && retry_after <= Duration::from_secs(90))
            );
        }
        assert_eq!(s.received_requests().await.unwrap().len(), 4);
        auth.shutdown().await.unwrap();
    }

    #[tokio::test]
    async fn refused_is_distinct_from_unknown_and_redirects_are_never_followed() {
        let (helix, auth, s) = client().await;
        reply(
            &s,
            "/helix/whispers",
            403,
            json!({"message":"private reason"}),
        )
        .await;
        assert_eq!(
            helix.send_whisper("456", "data").await.unwrap(),
            WhisperOutcome::Rejected
        );
        reply(&s, "/helix/whispers", 503, json!({})).await;
        assert_eq!(
            helix.send_whisper("456", "data").await.unwrap(),
            WhisperOutcome::Unknown
        );
        Mock::given(path("/helix/whispers"))
            .respond_with(
                ResponseTemplate::new(307)
                    .insert_header("Location", format!("{}/other", s.uri()).as_str()),
            )
            .expect(1)
            .mount(&s)
            .await;
        assert_eq!(
            helix.send_whisper("456", "data").await.unwrap(),
            WhisperOutcome::Unknown
        );
        assert_eq!(s.received_requests().await.unwrap().len(), 6);
        auth.shutdown().await.unwrap();
    }
}

impl TwitchAuth {
    pub(crate) async fn broadcaster_fixture(environment: DataEnvironment) -> (Self, MockServer) {
        let (mut auth, s) = fixture().await;
        auth.accounts[0].pin = Some("456".into());
        auth.accounts[0].tokens = Some(serde_json::from_value(tokens()).unwrap());
        reply(&s, "/validate", 200, json!({"client_id":CLIENT,"login":"pilot","user_id":"456","scopes":Role::Broadcaster.scopes(),"expires_in":900})).await;
        let service = Self::start_in(auth, environment);
        service.broadcaster_token().await.unwrap();
        (service, s)
    }
}

mod bot_switch {
    use super::*;

    async fn configured() -> (Session, MockServer) {
        let (mut old, s) = fixture().await;
        old.accounts[0].pin = Some("456".into());
        login(&mut old, &s, identity()).await.unwrap();
        assert!(matches!(
            old.begin_bot_switch("bot").await,
            Err(Error::Busy)
        ));
        reply(&s, "/revoke", 200, json!({})).await;
        old.disconnect(BOT).await.unwrap();
        let mut auth = Session::load(CLIENT, "pilot", "otherbot", old.vault)
            .await
            .unwrap();
        auth.oauth.base = s.uri();
        (auth, s)
    }

    fn replacement() -> Value {
        let mut v = identity();
        v["user_id"] = json!("789");
        v["login"] = json!("otherbot");
        v
    }

    async fn begin(auth: &mut Session, s: &MockServer) {
        reply(s, "/device", 200, grant()).await;
        auth.begin_bot_switch("otherbot").await.unwrap();
        reply(s, "/token", 200, tokens()).await;
    }

    #[tokio::test]
    async fn only_an_explicit_verified_switch_survives_reopen() {
        let (mut auth, s) = configured().await;
        reply(&s, "/revoke", 200, json!({})).await;
        assert_eq!(
            login(&mut auth, &s, replacement()).await,
            Err(Error::Denied)
        );
        begin(&mut auth, &s).await;
        reply(&s, "/validate", 503, json!({})).await;
        assert!(matches!(poll_now(&mut auth).await, Ok(Poll::Wait(_))));
        assert_eq!(auth.accounts[1].pin.as_deref(), Some("123"));
        assert!(auth.accounts[1].tokens.is_none());
        reply(&s, "/validate", 200, replacement()).await;
        assert!(matches!(poll_now(&mut auth).await, Ok(Poll::Connected(id)) if id.user_id=="789"));
        let mut restored = Session::load(CLIENT, "pilot", "otherbot", auth.vault)
            .await
            .unwrap();
        restored.oauth.base = s.uri();
        assert_eq!(restored.accounts[0].pin.as_deref(), Some("456"));
        assert_eq!(restored.accounts[1].pin.as_deref(), Some("789"));
        reply(&s, "/validate", 200, replacement()).await;
        assert_eq!(
            restored.access(BOT).await.unwrap().identity.login,
            "otherbot"
        );
    }

    #[tokio::test]
    async fn rejects_stale_configuration_and_cancels_only_the_requested_attempt() {
        let (mut fresh, _) = fixture().await;
        assert!(matches!(
            fresh.begin_bot_switch("bot").await,
            Err(Error::InvalidConfiguration)
        ));
        let (auth, s) = configured().await;
        let service = TwitchAuth::start(auth);
        assert!(service.begin_bot_switch("bot").await.is_err());
        reply(&s, "/device", 200, grant()).await;
        let activation = service.begin_bot_switch("otherbot").await.unwrap();
        assert_eq!(activation.user_code, "SHOW-123");
        assert!(service.begin(BOT).await.is_err());
        assert!(service.begin_bot_switch("otherbot").await.is_err());
        service.cancel(BOT).await.unwrap();
        assert!(service.poll(BOT).await.is_err());
        assert!(service.bot_token().await.is_err());
        service.shutdown().await.unwrap();
    }

    #[tokio::test]
    async fn rejected_switch_never_releases_the_pin_or_changes_the_broadcaster() {
        let (mut auth, s) = configured().await;
        for (field, wrong) in [
            ("login", json!("unrelated")),
            ("user_id", json!("123")),
            ("user_id", json!("456")),
            ("client_id", json!("otherclient")),
            ("scopes", json!(["chat:read"])),
        ] {
            let mut v = replacement();
            v[field] = wrong;
            begin(&mut auth, &s).await;
            reply(&s, "/validate", 200, v).await;
            reply(&s, "/revoke", 200, json!({})).await;
            assert_eq!(poll_now(&mut auth).await, Err(Error::Denied));
            assert_eq!(auth.accounts[0].pin.as_deref(), Some("456"));
            assert_eq!(auth.accounts[1].pin.as_deref(), Some("123"));
            assert!(auth.accounts[1].tokens.is_none());
        }
        begin(&mut auth, &s).await;
        reply(&s, "/validate", 503, json!({})).await;
        assert!(matches!(poll_now(&mut auth).await, Ok(Poll::Wait(_))));
        reply(&s, "/revoke", 200, json!({})).await;
        auth.cancel(BOT).await;
        reply(&s, "/device", 200, grant()).await;
        auth.begin_bot_switch("otherbot").await.unwrap();
        reply(&s, "/token", 400, json!({"message":"access_denied"})).await;
        assert_eq!(poll_now(&mut auth).await, Err(Error::Denied));
        let restored = Session::load(CLIENT, "pilot", "otherbot", auth.vault)
            .await
            .unwrap();
        assert_eq!(restored.accounts[1].pin.as_deref(), Some("123"));
        assert!(restored.accounts[1].tokens.is_none());
    }

    #[tokio::test]
    async fn failed_switch_write_revokes_the_grant_and_requires_reopen() {
        let (mut auth, s) = configured().await;
        begin(&mut auth, &s).await;
        reply(&s, "/validate", 200, replacement()).await;
        reply(&s, "/revoke", 200, json!({})).await;
        auth.vault = Vault::Memory {
            data: auth.vault.load().await.unwrap(),
            fail: true,
        };
        assert_eq!(poll_now(&mut auth).await, Err(Error::Storage));
        assert!(matches!(auth.access(BOT).await, Err(Error::Storage)));
        assert_eq!(auth.accounts[1].pin.as_deref(), Some("123"));
        let restored = Session::load(CLIENT, "pilot", "otherbot", auth.vault)
            .await
            .unwrap();
        assert_eq!(restored.accounts[1].pin.as_deref(), Some("123"));
        assert!(restored.accounts[1].tokens.is_none());
    }
}
