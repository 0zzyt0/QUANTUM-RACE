use crate::{
    fixtures::*,
    membership::{Roster, begin},
};
use serde_json::{Value, json};
use suit_core::{DataEnvironment::*, ErrorCode};
use wiremock::{
    Mock, MockServer, ResponseTemplate,
    matchers::{header, method, path, query_param},
};

async fn reply(s: &MockServer, p: &str, body: Value) {
    Mock::given(method("GET"))
        .and(path(p))
        .and(header("Authorization", "Bearer fake-access"))
        .and(header("Client-Id", "testpublicclient"))
        .respond_with(ResponseTemplate::new(200).set_body_json(body))
        .up_to_n_times(1)
        .expect(1)
        .mount(s)
        .await;
}

fn follower(id: &str) -> Value {
    json!({"user_id":id,"user_login":"pilot","user_name":"Pilot","followed_at":"2025-01-01T10:00:00.123456789Z"})
}

#[tokio::test]
async fn verifies_broadcaster_and_disambiguates_offline() {
    let (h, s) = helix().await;
    assert!(h.get_user("999", "45").await.is_err());
    assert!(h.get_user_by_login("456", "a&b").await.is_err());
    reply(
        &s,
        "/users",
        json!({"data":[{"id":"45","login":"pilot","display_name":"Pilot"}]}),
    )
    .await;
    assert_eq!(
        h.get_user("456", "45").await.unwrap().unwrap().login,
        "pilot"
    );
    reply(
        &s,
        "/users",
        json!({"data":[{"id":"45","login":"pilot","display_name":"Pilot"}]}),
    )
    .await;
    assert!(h.get_user_by_login("456", "other").await.is_err());
    reply(&s, "/streams", json!({"data":[]})).await;
    assert_eq!(h.stream_status("456").await.unwrap(), None);
    reply(&s,"/streams",json!({"data":[{"type":"live","user_id":"456","id":"789","viewer_count":7,"started_at":"2025-01-01T10:00:00Z"}]})).await;
    assert_eq!(h.stream_status("456").await.unwrap().unwrap().viewers, 7);
    assert!(h.stream_status("456").await.is_err());
}

#[tokio::test]
async fn paginated_sync_and_failed_refresh_preserve_state() {
    let (h, s) = helix().await;
    let (_dir, pool) = database(Production).await;
    let cursor = "abc+/=&";
    reply(
        &s,
        "/channels/followers",
        json!({"total":2,"data":[follower("11")],"pagination":{"cursor":cursor}}),
    )
    .await;
    Mock::given(path("/channels/followers"))
        .and(query_param("after", cursor))
        .and(query_param("broadcaster_id", "456"))
        .respond_with(
            ResponseTemplate::new(200)
                .set_body_json(json!({"total":2,"data":[follower("12")],"pagination":{}})),
        )
        .expect(1)
        .mount(&s)
        .await;
    assert_eq!(
        h.sync_followers("456", &pool).await.unwrap().payload.total,
        2
    );
    for body in [
        json!({"total":2,"data":[follower("11")],"pagination":{}}),
        json!({"total":2,"data":[follower("11"),follower("11")],"pagination":{}}),
        json!({"total":0,"data":[]}),
    ] {
        reply(&s, "/channels/followers", body).await;
        assert!(h.sync_followers("456", &pool).await.is_err());
    }
    let count = || {
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM users WHERE is_follower=1")
            .fetch_one(&pool)
    };
    assert_eq!(count().await.unwrap(), 2);
    reply(
        &s,
        "/channels/followers",
        json!({"total":0,"data":[],"pagination":{}}),
    )
    .await;
    h.sync_followers("456", &pool).await.unwrap();
    assert_eq!(count().await.unwrap(), 0);
}

#[tokio::test]
async fn subscriber_status_uses_v1_tiers_and_protects_privacy_and_order() {
    let (h, s) = helix().await;
    let (_dir, pool) = database(Production).await;
    let mut sub = follower("11");
    sub["broadcaster_id"] = json!("456");
    sub["tier"] = json!("2000");
    sub["is_gift"] = json!(true);
    reply(
        &s,
        "/subscriptions",
        json!({"total":1,"data":[sub],"pagination":{}}),
    )
    .await;
    let summary = h.sync_subscribers("456", &pool).await.unwrap();
    let status = || {
        sqlx::query_as::<_, (String, bool)>("SELECT tier,is_gift FROM subscription_status")
            .fetch_one(&pool)
    };
    assert_eq!(status().await.unwrap(), ("tier2".into(), true));
    let mut tx = begin(&pool, "456", Production).await.unwrap();
    assert!(
        Roster::Subscribers
            .apply(&mut tx, &[], summary.sent_at - 1, true)
            .await
            .is_err()
    );
    tx.rollback().await.unwrap();
    sqlx::query("UPDATE users SET anonymized_at=1,login='removed'")
        .execute(&pool)
        .await
        .unwrap();
    reply(
        &s,
        "/channels/followers",
        json!({"total":1,"data":[follower("11")],"pagination":{}}),
    )
    .await;
    h.sync_followers("456", &pool).await.unwrap();
    assert_eq!(
        sqlx::query_scalar::<_, String>("SELECT login FROM users")
            .fetch_one(&pool)
            .await
            .unwrap(),
        "removed"
    );
    let other_channel = begin(&pool, "999", Production).await.unwrap_err();
    assert_eq!(other_channel.code, ErrorCode::Conflict);
    assert!(other_channel.details.is_none());
    let (_dir, demo) = database(Demo).await;
    assert_eq!(
        begin(&demo, "456", Production).await.unwrap_err().code,
        ErrorCode::Conflict
    );
}

#[tokio::test]
async fn rate_limit_applies_to_subsequent_requests_and_redacts_body() {
    let (h, s) = helix().await;
    Mock::given(path("/streams"))
        .respond_with(
            ResponseTemplate::new(429)
                .insert_header("Retry-After", "30")
                .set_body_string("private"),
        )
        .expect(1)
        .mount(&s)
        .await;
    for _ in 0..2 {
        let e = h.stream_status("456").await.unwrap_err();
        assert!(!format!("{e:?}").contains("private"));
        assert_eq!(e.details.unwrap()["status"], 429);
    }
}

#[tokio::test]
async fn unauthorized_read_invalidates_broadcaster_without_automatic_resend() {
    let (h, s) = helix().await;
    Mock::given(path("/streams"))
        .respond_with(ResponseTemplate::new(401).set_body_string("private"))
        .expect(1)
        .mount(&s)
        .await;
    let e = h.stream_status("456").await.unwrap_err();
    assert_eq!(e.details.unwrap()["status"], 401);
    // No new /validate response is configured. A cached token would
    // incorrectly permit another HTTP request to /streams.
    assert!(h.stream_status("456").await.is_err());
    let calls = s.received_requests().await.unwrap();
    assert_eq!(calls.last().unwrap().url.path(), "/validate");
}

#[tokio::test]
async fn each_vault_syncs_both_rosters_only_into_its_profile() {
    let (_d, demo) = database(Demo).await;
    let (_p, prod) = database(Production).await;
    for (profile, pool, wrong) in [(Demo, &demo, &prod), (Production, &prod, &demo)] {
        let (h, s) = helix_for(profile).await;
        for error in [
            h.sync_followers("456", wrong).await.unwrap_err(),
            h.sync_subscribers("456", wrong).await.unwrap_err(),
        ] {
            assert_eq!(error.code, ErrorCode::Conflict);
            assert_eq!(error.details, Some(json!({"twitch":"PROFILE_MISMATCH"})));
        }
        assert!(
            s.received_requests()
                .await
                .unwrap()
                .iter()
                .all(|r| r.url.path() == "/validate")
        );
        reply(
            &s,
            "/channels/followers",
            json!({"total":1,"data":[follower("11")],"pagination":{}}),
        )
        .await;
        h.sync_followers("456", pool).await.unwrap();
        let mut sub = follower("11");
        sub["broadcaster_id"] = json!("456");
        sub["tier"] = json!("1000");
        sub["is_gift"] = json!(false);
        reply(
            &s,
            "/subscriptions",
            json!({"total":1,"data":[sub],"pagination":{}}),
        )
        .await;
        h.sync_subscribers("456", pool).await.unwrap();
        for query in [
            "SELECT count(*) FROM users WHERE is_follower=1",
            "SELECT count(*) FROM subscription_status",
        ] {
            assert_eq!(
                sqlx::query_scalar::<_, i64>(query)
                    .fetch_one(pool)
                    .await
                    .unwrap(),
                1
            );
            if profile == Demo {
                assert_eq!(
                    sqlx::query_scalar::<_, i64>(query)
                        .fetch_one(wrong)
                        .await
                        .unwrap(),
                    0
                );
            }
        }
    }
}

#[tokio::test]
async fn unknown_or_missing_profile_cannot_claim_a_channel() {
    // A migrated database protects this row with immutable triggers.
    // Model an invalid file without altering those safeguards.
    let pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(1)
        .connect("sqlite::memory:")
        .await
        .unwrap();
    sqlx::query("CREATE TABLE application_settings(key TEXT PRIMARY KEY, value_json TEXT, updated_at INTEGER)").execute(&pool).await.unwrap();
    for statement in [
        r#"INSERT INTO application_settings(key,value_json) VALUES('environment','"unknown"')"#,
        "DELETE FROM application_settings WHERE key='environment'",
    ] {
        sqlx::query(statement).execute(&pool).await.unwrap();
        for profile in [Production, Demo] {
            let error = begin(&pool, "456", profile).await.unwrap_err();
            assert_eq!(error.code, ErrorCode::Conflict);
            assert_eq!(error.details, Some(json!({"twitch":"PROFILE_MISMATCH"})));
        }
        assert_eq!(
            sqlx::query_scalar::<_, i64>(
                "SELECT count(*) FROM application_settings WHERE key='suit_twitch_broadcaster'"
            )
            .fetch_one(&pool)
            .await
            .unwrap(),
            0
        );
    }
}

#[tokio::test]
async fn chatters_require_the_broadcaster_and_return_one_private_profile_snapshot() {
    for profile in [Demo, Production] {
        let (h, s) = helix_for(profile).await;
        assert!(h.chatters("999").await.is_err());
        assert!(
            s.received_requests()
                .await
                .unwrap()
                .iter()
                .all(|r| r.url.path() == "/validate")
        );
        let cursor = "page+/=";
        for (page, id) in [(0, "11"), (1, "12")] {
            let mut request = Mock::given(method("GET"))
                .and(path("/chat/chatters"))
                .and(header("Authorization", "Bearer fake-access"))
                .and(header("Client-Id", "testpublicclient"))
                .and(query_param("moderator_id", "456"))
                .and(query_param("broadcaster_id", "456"))
                .and(query_param("first", "1000"));
            let pagination = if page == 0 {
                json!({"cursor":cursor})
            } else {
                request = request.and(query_param("after", cursor));
                json!({})
            };
            let user = json!({"user_id":id,"user_login":format!("pilot{id}"),"user_name":"Pilot"});
            request
                .respond_with(
                    ResponseTemplate::new(200)
                        .set_body_json(json!({"total":2,"data":[user],"pagination":pagination})),
                )
                .up_to_n_times(1)
                .expect(1)
                .mount(&s)
                .await;
        }
        let result = h.chatters("456").await.unwrap();
        assert_eq!(result.kind, "helix.chatters");
        assert!(result.received_at >= result.sent_at);
        assert_eq!(result.payload.broadcaster_id, "456");
        assert_eq!(result.payload.environment, profile);
        assert_eq!(
            result
                .payload
                .users
                .iter()
                .map(|u| u.id.as_str())
                .collect::<Vec<_>>(),
            ["11", "12"]
        );
        reply(
            &s,
            "/chat/chatters",
            json!({"total":0,"data":[],"pagination":{}}),
        )
        .await;
        assert!(h.chatters("456").await.unwrap().payload.users.is_empty());
    }
}

#[tokio::test]
async fn chatters_never_expose_partial_duplicate_or_unstable_pages() {
    let (h, s) = helix().await;
    for second in [
        json!({"total":2,"data":[follower("11")],"pagination":{}}),
        json!({"total":3,"data":[follower("12")],"pagination":{}}),
        json!({"total":2,"data":[follower("12")],"pagination":{"cursor":"a"}}),
        json!({"total":2,"data":[],"pagination":{}}),
        json!({"total":2,"data":[follower("0")],"pagination":{}}),
    ] {
        reply(
            &s,
            "/chat/chatters",
            json!({"total":2,"data":[follower("11")],"pagination":{"cursor":"a"}}),
        )
        .await;
        reply(&s, "/chat/chatters", second).await;
        assert!(h.chatters("456").await.is_err());
    }
    reply(
        &s,
        "/chat/chatters",
        json!({"total":2,"data":[follower("11")],"pagination":{"cursor":"a"}}),
    )
    .await;
    Mock::given(path("/chat/chatters"))
        .respond_with(ResponseTemplate::new(403).set_body_string("private"))
        .expect(1)
        .mount(&s)
        .await;
    let err = h.chatters("456").await.unwrap_err();
    assert_eq!(err.details, Some(json!({"status":403})));
    assert!(!format!("{err:?}").contains("private"));
}

#[tokio::test]
async fn future_helix_start_is_not_proof_of_live_status() {
    let (h, s) = helix().await;
    reply(&s,"/streams",json!({"data":[{"type":"live","user_id":"456","id":"789","viewer_count":7,"started_at":"2099-01-01T10:00:00Z"}]})).await;
    assert!(h.stream_status("456").await.is_err());
}

#[tokio::test]
async fn followers_sync_handles_twitch_total_drift_cross_page_duplicates_and_rejects_truncation() {
    let (h, s) = helix().await;
    let (_dir, pool) = database(Production).await;

    // Page 1 reports total=10 with 5 followers; page 2 drifts total=11, repeats user 15 across
    // the cursor boundary, has an empty display name and uppercase login, and ends with empty
    // cursor string — yielding 9 unique followers (within drift tolerance of total 11).
    let mut legacy = follower("19");
    legacy["user_login"] = json!("LegacyPilot");
    legacy["user_name"] = json!("");
    reply(
        &s,
        "/channels/followers",
        json!({
            "total": 10,
            "data": [follower("11"), follower("12"), follower("13"), follower("14"), follower("15")],
            "pagination": {"cursor": "c1"}
        }),
    )
    .await;
    Mock::given(path("/channels/followers"))
        .and(query_param("after", "c1"))
        .and(query_param("broadcaster_id", "456"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "total": 11,
            "data": [follower("15"), follower("16"), follower("17"), follower("18"), legacy],
            "pagination": {"cursor": ""}
        })))
        .expect(1)
        .mount(&s)
        .await;

    let summary = h.sync_followers("456", &pool).await.unwrap();
    assert_eq!(summary.payload.total, 9);
    let stored: i64 = sqlx::query_scalar("SELECT count(*) FROM users WHERE is_follower=1")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(stored, 9);
    let (login, display_name): (String, String) =
        sqlx::query_as("SELECT login, display_name FROM users WHERE twitch_user_id='19'")
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(
        (login.as_str(), display_name.as_str()),
        ("legacypilot", "legacypilot")
    );

    // Severe truncation (missing scope returning 0 of 20, or half-truncated 5 of 20) MUST still
    // fail with IntegrityError + reason `roster_truncated` and preserve the 9 synced followers.
    for truncated in [
        json!({"total": 20, "data": [], "pagination": {}}),
        json!({
            "total": 20,
            "data": [follower("21"), follower("22"), follower("23"), follower("24"), follower("25")],
            "pagination": {}
        }),
    ] {
        reply(&s, "/channels/followers", truncated).await;
        let err = h.sync_followers("456", &pool).await.unwrap_err();
        assert_eq!(err.code, ErrorCode::IntegrityError);
        assert_eq!(
            err.details.as_ref().and_then(|d| d["reason"].as_str()),
            Some("roster_truncated")
        );
    }
    let preserved: i64 = sqlx::query_scalar("SELECT count(*) FROM users WHERE is_follower=1")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(preserved, 9);
}

fn sub(id: &str) -> Value {
    let mut v = follower(id);
    v["broadcaster_id"] = json!("456");
    v["tier"] = json!("1000");
    v["is_gift"] = json!(false);
    v
}

async fn reply_after(s: &MockServer, p: &str, after: &str, body: Value) {
    Mock::given(path(p))
        .and(query_param("after", after))
        .and(query_param("broadcaster_id", "456"))
        .respond_with(ResponseTemplate::new(200).set_body_json(body))
        .up_to_n_times(1)
        .expect(1)
        .mount(s)
        .await;
}

fn reason(err: &suit_core::Error) -> Option<&str> {
    err.details.as_ref().and_then(|d| d["reason"].as_str())
}

async fn subscriber_count(pool: &sqlx::SqlitePool) -> i64 {
    sqlx::query_scalar("SELECT count(*) FROM subscription_status WHERE tier IS NOT NULL")
        .fetch_one(pool)
        .await
        .unwrap()
}

#[tokio::test]
async fn subscribers_sync_full_pagination_and_last_page_without_cursor() {
    let (h, s) = helix().await;
    let (_dir, pool) = database(Production).await;
    reply(
        &s,
        "/subscriptions",
        json!({"total":5,"data":[sub("11"),sub("12"),sub("13")],"pagination":{"cursor":"c1"}}),
    )
    .await;
    reply_after(
        &s,
        "/subscriptions",
        "c1",
        json!({"total":5,"data":[sub("14"),sub("15")],"pagination":{}}),
    )
    .await;
    assert_eq!(
        h.sync_subscribers("456", &pool)
            .await
            .unwrap()
            .payload
            .total,
        5
    );
    assert_eq!(subscriber_count(&pool).await, 5);
}

#[tokio::test]
async fn subscribers_sync_ends_on_twitch_trailing_cursor_when_rows_match_total() {
    let (h, s) = helix().await;
    let (_dir, pool) = database(Production).await;

    // Twitch keeps a cursor on the real last page and then serves an empty page
    // with yet another cursor.
    reply(
        &s,
        "/subscriptions",
        json!({"total":5,"data":[sub("11"),sub("12"),sub("13")],"pagination":{"cursor":"c1"}}),
    )
    .await;
    reply_after(
        &s,
        "/subscriptions",
        "c1",
        json!({"total":5,"data":[sub("14"),sub("15")],"pagination":{"cursor":"c2"}}),
    )
    .await;
    reply_after(
        &s,
        "/subscriptions",
        "c2",
        json!({"total":5,"data":[],"pagination":{"cursor":"c3"}}),
    )
    .await;
    assert_eq!(
        h.sync_subscribers("456", &pool)
            .await
            .unwrap()
            .payload
            .total,
        5
    );
    assert_eq!(subscriber_count(&pool).await, 5);

    // The last page repeats a cursor already followed.
    reply(
        &s,
        "/subscriptions",
        json!({"total":4,"data":[sub("11"),sub("12")],"pagination":{"cursor":"c1"}}),
    )
    .await;
    reply_after(
        &s,
        "/subscriptions",
        "c1",
        json!({"total":4,"data":[sub("13"),sub("14")],"pagination":{"cursor":"c1"}}),
    )
    .await;
    assert_eq!(
        h.sync_subscribers("456", &pool)
            .await
            .unwrap()
            .payload
            .total,
        4
    );
    assert_eq!(subscriber_count(&pool).await, 4);

    // Past the end Twitch replays records already seen under a fresh cursor.
    reply(
        &s,
        "/subscriptions",
        json!({"total":2,"data":[sub("11"),sub("12")],"pagination":{"cursor":"c1"}}),
    )
    .await;
    reply_after(
        &s,
        "/subscriptions",
        "c1",
        json!({"total":2,"data":[sub("12")],"pagination":{"cursor":"c2"}}),
    )
    .await;
    assert_eq!(
        h.sync_subscribers("456", &pool)
            .await
            .unwrap()
            .payload
            .total,
        2
    );
}

#[tokio::test]
async fn subscribers_cursor_rejections_preserve_stored_roster() {
    let (h, s) = helix().await;
    let (_dir, pool) = database(Production).await;
    reply(
        &s,
        "/subscriptions",
        json!({"total":3,"data":[sub("11"),sub("12"),sub("13")],"pagination":{}}),
    )
    .await;
    h.sync_subscribers("456", &pool).await.unwrap();
    assert_eq!(subscriber_count(&pool).await, 3);

    let five = || json!([sub("21"), sub("22"), sub("23"), sub("24"), sub("25")]);

    // A repeated cursor far short of `total` is a partial roster, not the end.
    reply(
        &s,
        "/subscriptions",
        json!({"total":20,"data":five(),"pagination":{"cursor":"c1"}}),
    )
    .await;
    reply_after(
        &s,
        "/subscriptions",
        "c1",
        json!({"total":20,"data":[sub("26")],"pagination":{"cursor":"c1"}}),
    )
    .await;
    let err = h.sync_subscribers("456", &pool).await.unwrap_err();
    assert_eq!(err.code, ErrorCode::IntegrityError);
    assert_eq!(reason(&err), Some("roster_cursor_repeated"));
    let details = err.details.as_ref().unwrap();
    assert_eq!(
        (&details["pages"], &details["rows"], &details["total"]),
        (&json!(2), &json!(6), &json!(20))
    );
    assert!(!details.to_string().contains("c1"));

    // A cursor that yields only an empty page while rows are short.
    reply(
        &s,
        "/subscriptions",
        json!({"total":20,"data":five(),"pagination":{"cursor":"c1"}}),
    )
    .await;
    reply_after(
        &s,
        "/subscriptions",
        "c1",
        json!({"total":20,"data":[],"pagination":{"cursor":"c2"}}),
    )
    .await;
    let err = h.sync_subscribers("456", &pool).await.unwrap_err();
    assert_eq!(reason(&err), Some("roster_cursor_stalled"));

    // Only a runaway cursor is refused; the log gets its shape, never the value.
    let huge = format!("secretcursor {}é", "A".repeat(64 * 1024));
    reply(
        &s,
        "/subscriptions",
        json!({"total":20,"data":five(),"pagination":{"cursor":huge}}),
    )
    .await;
    let err = h.sync_subscribers("456", &pool).await.unwrap_err();
    assert_eq!(reason(&err), Some("roster_cursor_format"));
    let details = err.details.unwrap();
    assert_eq!(details["cursorBytes"], json!(huge.len()));
    assert_eq!(details["cursorChars"], json!(huge.chars().count()));
    assert_eq!(details["cursorWhitespace"], json!(1));
    assert_eq!(details["cursorNonAscii"], json!(1));
    assert_eq!(details["cursorMaxBytes"], json!(64 * 1024));
    assert_eq!(
        (&details["pages"], &details["rows"], &details["total"]),
        (&json!(1), &json!(5), &json!(20))
    );
    assert!(!details.to_string().contains("secret"));

    // The last page ends without a cursor but the roster is still short.
    reply(
        &s,
        "/subscriptions",
        json!({"total":20,"data":five(),"pagination":{}}),
    )
    .await;
    let err = h.sync_subscribers("456", &pool).await.unwrap_err();
    assert_eq!(reason(&err), Some("roster_truncated"));

    assert_eq!(subscriber_count(&pool).await, 3);
}

/// SQP-078: Twitch's cursor is opaque. A long cursor with base64/URL symbols,
/// spaces or non-ASCII must reach the next request intact, percent-encoded.
#[tokio::test]
async fn subscribers_accept_any_opaque_cursor_shape() {
    let (h, s) = helix().await;
    let (_dir, pool) = database(Production).await;
    let long = format!("eyJiIjp7+/={}", "Q".repeat(5000));
    let odd = "a b\tc|é~{}\"%&?#";
    reply(
        &s,
        "/subscriptions",
        json!({"total":3,"data":[sub("11")],"pagination":{"cursor":long}}),
    )
    .await;
    reply_after(
        &s,
        "/subscriptions",
        &long,
        json!({"total":3,"data":[sub("12")],"pagination":{"cursor":odd}}),
    )
    .await;
    reply_after(
        &s,
        "/subscriptions",
        odd,
        json!({"total":3,"data":[sub("13")],"pagination":{}}),
    )
    .await;
    let summary = h.sync_subscribers("456", &pool).await.unwrap();
    assert_eq!(summary.payload.total, 3);
    assert_eq!(subscriber_count(&pool).await, 3);
}
