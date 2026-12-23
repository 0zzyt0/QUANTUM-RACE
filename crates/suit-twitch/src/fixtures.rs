use crate::{auth::TwitchAuth, helix::Helix};
use sqlx::SqlitePool;
use suit_core::DataEnvironment;
use wiremock::MockServer;

pub(crate) async fn helix() -> (Helix<TwitchAuth>, MockServer) {
    helix_for(DataEnvironment::Production).await
}

pub(crate) async fn helix_for(environment: DataEnvironment) -> (Helix<TwitchAuth>, MockServer) {
    let (auth, s) = TwitchAuth::broadcaster_fixture(environment).await;
    let mut h = Helix::new("testpublicclient", auth).unwrap();
    h.mock_base = s.uri();
    (h, s)
}

pub(crate) async fn database(env: DataEnvironment) -> (tempfile::TempDir, SqlitePool) {
    let dir = tempfile::tempdir().unwrap();
    let opts = suit_db::OpenOptions::new(dir.path().join("test.sqlite"), env);
    (dir, suit_db::open_database(opts).await.unwrap().pool)
}
