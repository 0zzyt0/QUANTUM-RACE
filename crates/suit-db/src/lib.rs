//! SQLite layer for SUIT - QUANTUM PLAY! (ADR-0023 §3).
//!
//! Opens database files written by QUANTUM PLAY v1 (schema 0000–0025) and by
//! SUIT with the same guarantees as v1 `openDatabase`: environment binding,
//! connection pragmas, corruption detection, a backup before pending
//! migrations, and fail-closed checks of every stored value.

mod checks;
mod migrate;
mod open;
pub mod queries;

pub use checks::assert_stored_values;
pub use migrate::{MIGRATIONS, Migration};
pub use open::{Database, OpenOptions, open_database};
