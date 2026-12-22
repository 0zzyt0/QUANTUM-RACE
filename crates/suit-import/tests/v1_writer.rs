//! Run after the TypeScript rehearsal with the same empty output directory.
#[tokio::test]
#[ignore = "requires synthetic v1 driver output from suit-import-rehearsal.test.ts"]
async fn read_both_synthetic_files_from_v1_driver() {
    use suit_core::DataEnvironment::*;
    let root = std::path::PathBuf::from(std::env::var("SUIT_V1_IMPORT_CROSSCHECK").unwrap());
    let dest = tempfile::tempdir().unwrap();
    let mut m = suit_import::maintenance::Maintenance::start(dest.path()).unwrap();
    for (name, env) in [("demo", Demo), ("production", Production)] {
        let path = root.join(format!("{name}.sqlite"));
        let before = std::fs::read(&path).unwrap();
        let report = suit_import::inspect_v1(&path, env, &[root.join("suit.sqlite")])
            .await
            .unwrap();
        assert_eq!(
            (
                report.viewers,
                report.giveaway_qc,
                report.loyalty_qc,
                report.wallet_tickets
            ),
            (1, 80, 20, 3)
        );
        assert_eq!(report.wallet_since.is_some(), env == Production);
        assert!(report.blockers.is_empty());
        for replace in [false, true] {
            assert!(
                m.import(&path, env, |review| {
                    assert_eq!(review.candidate, report);
                    assert_eq!(review.destination.is_some(), replace);
                    true
                })
                .await
                .unwrap()
            );
            assert_eq!(m.selected(), Ok(env));
            let conn = rusqlite::Connection::open(dest.path().join(if env == Production {
                "suit.sqlite"
            } else {
                "suit.demo.sqlite"
            }))
            .unwrap();
            let counts: (i64, i64, i64) = conn
                .query_row(
                    "SELECT (SELECT count(*) FROM twitch_event_receipts),
                       (SELECT count(*) FROM audit_logs WHERE action='wallet.production_activated'),
                       (SELECT count(*) FROM audit_logs WHERE action='suit.profile.installed')",
                    [],
                    |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
                )
                .unwrap();
            assert_eq!(counts, (1, i64::from(env == Production), 1));
        }
        assert_eq!(std::fs::read(path).unwrap(), before);
    }
}
