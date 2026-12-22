use rusqlite::{Connection, config::DbConfig};
use std::{fs, path::PathBuf};
use suit_core::DataEnvironment::{self, Demo, Production};
use suit_import::{Blocker, Report, inspect_v1};

struct Fixture {
    db: Connection,
    path: PathBuf,
    protected: Vec<PathBuf>,
    _dir: tempfile::TempDir,
}

impl Fixture {
    fn new(env: DataEnvironment) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("private-legacy.sqlite");
        let db = Connection::open(&path).unwrap();
        db.execute_batch("CREATE TABLE IF NOT EXISTS database_migrations (id TEXT PRIMARY KEY NOT NULL, applied_at INTEGER NOT NULL)").unwrap();
        for m in &suit_db::MIGRATIONS[..26] {
            for sql in m.sql.split("--> statement-breakpoint") {
                db.execute_batch(sql).unwrap();
            }
            db.execute("INSERT INTO database_migrations VALUES (?, 1)", [m.id])
                .unwrap();
        }
        db.execute(
            "INSERT INTO application_settings VALUES ('environment',?,1)",
            [env.as_json()],
        )
        .unwrap();
        let protected = vec![dir.path().join("suit.sqlite"), dir.path().join("staging")];
        Self {
            db,
            path,
            protected,
            _dir: dir,
        }
    }
    fn exec(&self, sql: &str) {
        self.db.execute_batch(sql).unwrap();
    }
    async fn inspect(&self, env: DataEnvironment) -> Result<Report, Blocker> {
        inspect_v1(&self.path, env, &self.protected).await
    }
    // Generate historical and inconsistent rows without changing the schema.
    fn synthetic_rows(&self, sql: &str) {
        self.db
            .set_db_config(DbConfig::SQLITE_DBCONFIG_ENABLE_TRIGGER, false)
            .unwrap();
        self.exec(sql);
        self.db
            .set_db_config(DbConfig::SQLITE_DBCONFIG_ENABLE_TRIGGER, true)
            .unwrap();
    }
}

const VIEWER: &str =
    "INSERT INTO users (id,twitch_user_id,login,display_name,created_at,updated_at)
                      VALUES (1,'9876543','secret_login','Private Viewer',1,1)";
const MONEY: &str = "INSERT INTO quantum_transactions VALUES
    (1,'credit',1,'giveaway',80,'admin',1,NULL,'owner',1),
    (2,'earn',1,'loyalty',25,'admin',1,NULL,'owner',2),
    (3,'debit',1,'loyalty',-5,'admin',1,NULL,'owner',3);
    INSERT INTO quantum_balances VALUES(1,80,20,80,25,3);
    INSERT INTO ticket_wallet_transactions VALUES(1,'tickets',1,3,'admin',NULL,'owner',3);";

#[tokio::test]
async fn sees_committed_wal_only_without_touching_source_or_disclosing_identity() {
    let f = Fixture::new(Demo);
    f.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;");
    f.exec(VIEWER);
    f.exec(MONEY);
    f.exec("BEGIN; UPDATE quantum_balances SET giveaway_qp=100;");
    let files = || {
        let main = fs::read(&f.path).unwrap();
        let wal = fs::read(f.path.with_extension("sqlite-wal")).unwrap();
        let shm = f.path.with_extension("sqlite-shm");
        // SQLite holds byte-range locks on the live SHM file on Windows.
        #[cfg(windows)]
        let index = {
            let metadata = fs::metadata(shm).unwrap();
            (metadata.len(), metadata.modified().unwrap())
        };
        #[cfg(not(windows))]
        let index = fs::read(shm).unwrap();
        (main, wal, index)
    };
    let before = files();
    let report = f.inspect(Demo).await.unwrap();
    assert_eq!(files(), before);
    assert_eq!(
        (
            report.viewers,
            report.giveaway_qc,
            report.loyalty_qc,
            report.wallet_tickets
        ),
        (1, 80, 20, 3)
    );
    assert!(report.blockers.is_empty());
    let json = serde_json::to_string(&report).unwrap();
    for secret in [
        "secret_login",
        "Private Viewer",
        "9876543",
        "private-legacy",
    ] {
        assert!(!json.contains(secret));
    }
    f.exec("ROLLBACK");
}

#[tokio::test]
async fn requires_explicit_binding_and_keeps_legacy_wallet_blocked() {
    let f = Fixture::new(Production);
    assert_eq!(f.inspect(Demo).await, Err(Blocker::WrongEnvironment));
    assert_eq!(
        f.inspect(Production).await.unwrap().blockers,
        [Blocker::LegacyWallet]
    );
    f.synthetic_rows("DELETE FROM application_settings");
    assert_eq!(f.inspect(Production).await, Err(Blocker::WrongEnvironment));
}

#[tokio::test]
async fn rejects_unknown_or_missing_migrations_and_modified_schema() {
    let f = Fixture::new(Demo);
    f.exec("INSERT INTO database_migrations VALUES ('future',2)");
    assert_eq!(f.inspect(Demo).await, Err(Blocker::UnsupportedMigrations));
    f.exec("DELETE FROM database_migrations WHERE id IN ('future','0025_production_wallet')");
    assert_eq!(f.inspect(Demo).await, Err(Blocker::UnsupportedMigrations));
    f.exec(
        "INSERT INTO database_migrations VALUES ('0025_production_wallet',2);
            DROP TRIGGER wallet_tx_no_update",
    );
    assert_eq!(f.inspect(Demo).await, Err(Blocker::UnexpectedSchema));
}

#[tokio::test]
async fn rejects_mismatched_caches_missing_rows_and_corrupt_audit() {
    let f = Fixture::new(Demo);
    f.exec(VIEWER);
    f.exec(MONEY);
    f.synthetic_rows("UPDATE quantum_balances SET lifetime_loyalty_qp=20");
    assert_eq!(f.inspect(Demo).await, Err(Blocker::Ledger));
    f.synthetic_rows("DELETE FROM quantum_balances");
    assert_eq!(f.inspect(Demo).await, Err(Blocker::Ledger));
    f.synthetic_rows("INSERT INTO audit_logs VALUES (1,'bad','actor',NULL,NULL,'{}',1,'x','y')");
    assert_eq!(f.inspect(Demo).await, Err(Blocker::Audit));
}

#[tokio::test]
async fn rejects_missing_files_and_protected_paths_including_aliases() {
    let f = Fixture::new(Demo);
    assert_eq!(
        inspect_v1(&f.path, Demo, &[]).await,
        Err(Blocker::UnsafePath)
    );
    assert_eq!(
        inspect_v1(&f.protected[0], Demo, &f.protected).await,
        Err(Blocker::NeedsBackup)
    );
    assert!(!f.protected[0].exists());
    fs::create_dir(&f.protected[1]).unwrap();
    let staged = f.protected[1].join("copy");
    fs::copy(&f.path, &staged).unwrap();
    assert_eq!(
        inspect_v1(&staged, Demo, &f.protected).await,
        Err(Blocker::UnsafePath)
    );
    #[cfg(unix)]
    {
        let alias = f.path.with_extension("alias");
        std::os::unix::fs::symlink(&f.path, &alias).unwrap();
        assert_eq!(
            inspect_v1(&alias, Demo, &f.protected).await,
            Err(Blocker::UnsafePath)
        );
    }
    fs::hard_link(&f.path, &f.protected[0]).unwrap();
    assert_eq!(f.inspect(Demo).await, Err(Blocker::UnsafePath));
}

#[tokio::test]
async fn lists_all_games_and_unresolved_seasons_without_settling_anything() {
    let f = Fixture::new(Demo);
    f.synthetic_rows(r#"
        INSERT INTO application_settings VALUES
         ('coin_round_v1','{"state":"open","id":"c"}',1),
         ('race.recreation.a','{"state":"ready","id":"a"}',1),
         ('race.recreation.b','{"state":"running","id":"b"}',1),
         ('race.recreation.c','{"state":"cancelled","id":"c","settlementError":true}',1),
         ('race.recreation.d','{"state":"settled","id":"d"}',1);
        INSERT INTO quiz_live_sessions(id,mode,seed,rules_json,pool_json,status,created_at,updated_at)
        VALUES ('a','demo',1,'{}','[]','lobby',1,1),('b','demo',1,'{}','[]','running',1,1),
               ('c','demo',1,'{}','[]','finished',1,1),('d','demo',1,'{}','[]','abandoned',1,1);
        INSERT INTO giveaway_seasons(name,state,opens_at,closes_at,draw_at,timezone,created_at,updated_at)
        VALUES ('test1','DRAFT',1,2,3,'UTC',1,1),('test2','OPEN',1,2,3,'UTC',1,1),
               ('test3','ENTRIES_LOCKED',1,2,3,'UTC',1,1),('test4','DRAW_COMMITTED',1,2,3,'UTC',1,1),
               ('test5','CANCELLED',1,2,3,'UTC',1,1);"#);
    let before = fs::read(&f.path).unwrap();
    let r = f.inspect(Demo).await.unwrap();
    assert_eq!(
        r.blockers,
        [
            Blocker::Coin,
            Blocker::Quiz,
            Blocker::Race,
            Blocker::Giveaway
        ]
    );
    assert_eq!(
        (
            r.pending.coin,
            r.pending.quiz,
            r.pending.races,
            r.pending.giveaways
        ),
        (1, 3, 3, 4)
    );
    assert_eq!(fs::read(&f.path).unwrap(), before);
    f.synthetic_rows("UPDATE quiz_live_sessions SET mode='production' WHERE id='a'");
    assert_eq!(f.inspect(Demo).await, Err(Blocker::WrongEnvironment));
}

#[tokio::test]
async fn draw_reveal_and_expired_reserve_claim_do_not_close_a_giveaway() {
    let f = Fixture::new(Demo);
    f.exec(VIEWER);
    f.synthetic_rows("INSERT INTO giveaway_seasons(id,name,state,opens_at,closes_at,draw_at,timezone,created_at,updated_at)
        VALUES (1,'test','RACING',1,2,3,'UTC',1,1);
        INSERT INTO giveaway_commitments VALUES(1,1,'draw','a','b',1,2,'chain','3','{}','hash','demo',1,'owner');
        INSERT INTO giveaway_snapshots VALUES(1,1,'draw','s','h','1',1,2);
        INSERT INTO giveaway_draws VALUES(1,1,'draw','3','r','s','1','1','alias',1,'{}',3)");
    assert_eq!(f.inspect(Demo).await.unwrap().pending.races, 1);
    f.synthetic_rows("UPDATE giveaway_seasons SET state='WINNER_REVEALED'");
    assert_eq!(f.inspect(Demo).await.unwrap().blockers, [Blocker::Giveaway]);
    f.synthetic_rows("UPDATE giveaway_seasons SET state='PRIZE_PENDING';
        INSERT INTO prize_claims(id,season_id,draw_id,winner_user_id,status,claim_deadline_at,created_at,updated_at,current_rank)
        VALUES (1,1,'draw',1,'pending',5,4,4,2)");
    for status in ["pending", "contacted", "claimed"] {
        f.synthetic_rows(&format!("UPDATE prize_claims SET status='{status}'"));
        assert_eq!(
            f.inspect(Demo).await.unwrap().blockers,
            [Blocker::Giveaway, Blocker::Prize]
        );
    }
    f.synthetic_rows("UPDATE prize_claims SET status='forfeited',closed_at=6");
    assert_eq!(f.inspect(Demo).await.unwrap().blockers, [Blocker::Giveaway]);
    f.synthetic_rows("UPDATE giveaway_seasons SET state='COMPLETED'");
    assert_eq!(f.inspect(Demo).await, Err(Blocker::InconsistentState));
    f.synthetic_rows("UPDATE prize_claims SET status='delivered'");
    assert!(f.inspect(Demo).await.unwrap().blockers.is_empty());
    f.synthetic_rows("UPDATE prize_claims SET draw_id='other'");
    assert_eq!(f.inspect(Demo).await, Err(Blocker::InconsistentState));
}

#[tokio::test]
async fn fails_closed_on_unknown_states_or_invalid_round_json() {
    let f = Fixture::new(Demo);
    f.exec("INSERT INTO application_settings VALUES('coin_round_v1','{}',1)");
    for value in [
        "{",
        r#"{"id":"c","state":"unknown"}"#,
        r#"{"state":"settled"}"#,
    ] {
        f.db.execute(
            "UPDATE application_settings SET value_json=? WHERE key='coin_round_v1'",
            [value],
        )
        .unwrap();
        assert_eq!(f.inspect(Demo).await, Err(Blocker::InconsistentState));
    }
}

#[tokio::test]
async fn refuses_negative_or_inexact_wallet_totals_and_orphan_rows() {
    let f = Fixture::new(Demo);
    f.exec(VIEWER);
    f.synthetic_rows(
        "INSERT INTO ticket_wallet_transactions VALUES(1,'bad',1,-1,'admin',NULL,'owner',1)",
    );
    assert_eq!(f.inspect(Demo).await, Err(Blocker::Ledger));
    f.synthetic_rows("UPDATE ticket_wallet_transactions SET amount=9007199254740992");
    assert_eq!(f.inspect(Demo).await, Err(Blocker::InvalidData));
    f.synthetic_rows(
        "PRAGMA foreign_keys=OFF; UPDATE ticket_wallet_transactions SET amount=1,user_id=2",
    );
    assert_eq!(f.inspect(Demo).await, Err(Blocker::InvalidData));
}

#[tokio::test]
async fn refuses_interrupted_journal_and_unknown_schema_without_repair() {
    let f = Fixture::new(Demo);
    let journal = f.path.with_extension("sqlite-journal");
    fs::write(&journal, b"unresolved").unwrap();
    assert_eq!(f.inspect(Demo).await, Err(Blocker::NeedsBackup));
    assert_eq!(fs::read(&journal).unwrap(), b"unresolved");
    let other = Fixture::new(Demo);
    other.exec("CREATE VIEW unexpected AS SELECT * FROM users");
    assert_eq!(other.inspect(Demo).await, Err(Blocker::UnexpectedSchema));
}

#[tokio::test]
async fn checks_production_activation_evidence_and_unified_rules() {
    use sqlx::{Connection as _, sqlite::SqliteConnectOptions};
    use suit_economy::{
        audit::{AuditEntry, write_audit},
        settings::WALLET_ACTIVATION,
    };
    for valid in [true, false] {
        let f = Fixture::new(Production);
        let mut db =
            sqlx::SqliteConnection::connect_with(&SqliteConnectOptions::new().filename(&f.path))
                .await
                .unwrap();
        f.exec(r#"INSERT INTO reward_rules VALUES(1,'{"version":1,"tickets":{"unifiedQp":true,"loyaltyBonus":{"enabled":false}}}',1,'owner')"#);
        write_audit(&mut db,&AuditEntry {
            action: WALLET_ACTIVATION,actor:"owner",target_type:Some("wallet"),target_id:Some("production"),
            at:42, payload: serde_json::json!({
                "backup":"pre-wallet-00000000-0000-0000-0000-000000000001.sqlite",
                "digest":"a".repeat(64),"sha256":"b".repeat(64),"tickets":0,"viewers":0,"seasons":0,
                "rate": if valid { 10 } else { 0 }
            })
        }).await.unwrap();
        db.close().await.unwrap();
        if valid {
            let r = f.inspect(Production).await.unwrap();
            assert!(r.blockers.is_empty());
            assert_eq!(r.wallet_since, Some(42));
            f.synthetic_rows("DELETE FROM reward_rules");
            assert_eq!(f.inspect(Production).await, Err(Blocker::Wallet));
        } else {
            assert_eq!(f.inspect(Production).await, Err(Blocker::Wallet));
        }
    }
}

#[tokio::test]
async fn refuses_a_torn_wal_instead_of_reporting_stale_balances() {
    let f = Fixture::new(Demo);
    f.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;");
    f.exec(VIEWER);
    let copy = f.path.with_extension("copy");
    fs::copy(&f.path, &copy).unwrap();
    let mut wal = fs::read(f.path.with_extension("sqlite-wal")).unwrap();
    wal.pop();
    fs::write(f.path.with_extension("copy-wal"), wal).unwrap();
    assert_eq!(
        inspect_v1(&copy, Demo, &f.protected).await,
        Err(Blocker::NeedsBackup)
    );
}

#[tokio::test]
async fn refuses_full_length_wal_corruption_even_if_earlier_commits_survive() {
    let f = Fixture::new(Demo);
    f.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;");
    f.exec(VIEWER);
    f.exec(MONEY);
    let copy = f.path.with_extension("copy");
    fs::copy(&f.path, &copy).unwrap();
    let wal = fs::read(f.path.with_extension("sqlite-wal")).unwrap();
    let size = u32::from_be_bytes(wal[8..12].try_into().unwrap()) as usize;
    let second = 32 + 24 + size;
    assert!(wal.len() >= second + 24 + size);
    let sidecar = f.path.with_extension("copy-wal");
    fs::write(&sidecar, &wal).unwrap();
    assert_eq!(
        inspect_v1(&copy, Demo, &f.protected)
            .await
            .unwrap()
            .wallet_tickets,
        3
    );
    // Header checksum, frame salt, frame checksum, payload and final byte.
    for offset in [24, second + 8, second + 16, second + 24, wal.len() - 1] {
        let mut damaged = wal.clone();
        damaged[offset] ^= 1;
        fs::write(&sidecar, &damaged).unwrap();
        assert_eq!(
            inspect_v1(&copy, Demo, &f.protected).await,
            Err(Blocker::NeedsBackup)
        );
        assert_eq!(fs::read(&sidecar).unwrap(), damaged);
    }
}

#[cfg(windows)]
#[tokio::test]
async fn windows_refuses_case_aliases_and_handles_unicode_in_paths() {
    let f = Fixture::new(Demo);
    let path = f.path.with_file_name("sesión v1.sqlite");
    fs::copy(&f.path, &path).unwrap();
    assert!(
        inspect_v1(&path, Demo, &f.protected)
            .await
            .unwrap()
            .blockers
            .is_empty()
    );
    assert_eq!(
        inspect_v1(&path, Demo, &[path.with_file_name("SESIÓN V1.SQLITE")]).await,
        Err(Blocker::UnsafePath)
    );
}

#[cfg(windows)]
#[tokio::test]
async fn windows_locked_source_requires_backup_and_remains_unchanged() {
    use std::os::windows::fs::OpenOptionsExt;
    let f = Fixture::new(Demo);
    let path = f.path.with_file_name("locked.sqlite");
    fs::copy(&f.path, &path).unwrap();
    let before = fs::read(&path).unwrap();
    let lock = fs::OpenOptions::new()
        .read(true)
        .share_mode(0)
        .open(&path)
        .unwrap();
    assert_eq!(
        inspect_v1(&path, Demo, &f.protected).await,
        Err(Blocker::NeedsBackup)
    );
    drop(lock);
    assert_eq!(fs::read(&path).unwrap(), before);
    assert!(
        inspect_v1(&path, Demo, &f.protected)
            .await
            .unwrap()
            .blockers
            .is_empty()
    );
}
