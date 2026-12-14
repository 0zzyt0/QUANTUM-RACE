//! Embeds the SQL migrations (ADR-0023 §3).
//!
//! * 0000–0025 are read **in place** from `packages/database/drizzle/`, the
//!   source of truth of QUANTUM PLAY v1, so SUIT applies them byte for byte.
//! * 0026+ live in `crates/suit-db/migrations/` and exist only in SUIT.
//!
//! The v1 schema is frozen at 0025. A new v1 migration fails this build on
//! purpose: it must be coordinated in the agent channel (#81) first.

use std::{env, fs, path::PathBuf};

const V1_FROZEN: &[&str] = &[
    "0000_initial",
    "0001_append_only_guards",
    "0002_integrity_guards",
    "0003_unique_aliases",
    "0004_sqlite_integrity_hardening",
    "0005_twitch_names_and_fair_draw",
    "0006_fair_draw_guards",
    "0007_twitch_event_receipts",
    "0008_prize_claims",
    "0009_prize_claim_chain",
    "0010_public_draw_evidence",
    "0011_publication_destination",
    "0012_prize_operations",
    "0013_prize_turns",
    "0014_prize_claimed",
    "0015_prize_guards",
    "0016_ticket_cutoff",
    "0017_prize_chain_insert",
    "0018_quiz_persistence",
    "0019_quiz_review",
    "0020_sub_events",
    "0021_ship_preferences",
    "0022_ticket_wallet",
    "0023_quiz_wallet_rewards",
    "0024_quiz_wallet_session_guard",
    "0025_production_wallet",
];

fn sql_ids(dir: &PathBuf) -> Vec<String> {
    let mut ids: Vec<String> = fs::read_dir(dir)
        .unwrap_or_else(|e| panic!("cannot read {}: {e}", dir.display()))
        .filter_map(|e| e.ok())
        .filter_map(|e| e.file_name().into_string().ok())
        .filter_map(|n| n.strip_suffix(".sql").map(str::to_owned))
        .collect();
    ids.sort();
    ids
}

fn main() {
    let manifest = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap());
    let v1_dir = manifest
        .join("../../packages/database/drizzle")
        .canonicalize()
        .unwrap();
    let suit_dir = manifest.join("migrations");
    println!("cargo:rerun-if-changed={}", v1_dir.display());
    println!("cargo:rerun-if-changed={}", suit_dir.display());

    let v1 = sql_ids(&v1_dir);
    assert_eq!(
        v1, V1_FROZEN,
        "packages/database/drizzle changed: the v1 schema is frozen at 0025 for SUIT. \
         Coordinate the change in #81 and update V1_FROZEN in crates/suit-db/build.rs."
    );
    let suit = sql_ids(&suit_dir);
    for id in &suit {
        assert!(
            id.as_str() > "0025",
            "SUIT migration {id} must be numbered 0026 or later"
        );
    }

    let mut out = String::from("pub const MIGRATIONS: &[Migration] = &[\n");
    for id in &v1 {
        let path = v1_dir.join(format!("{id}.sql"));
        out += &format!(
            "    Migration {{ id: {id:?}, sql: include_str!({:?}) }},\n",
            path.display().to_string()
        );
    }
    for id in &suit {
        let path = suit_dir.canonicalize().unwrap().join(format!("{id}.sql"));
        out += &format!(
            "    Migration {{ id: {id:?}, sql: include_str!({:?}) }},\n",
            path.display().to_string()
        );
    }
    out += "];\n";
    fs::write(
        PathBuf::from(env::var("OUT_DIR").unwrap()).join("migrations.rs"),
        out,
    )
    .unwrap();
}
