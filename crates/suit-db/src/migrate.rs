use sqlx::{Connection, SqliteConnection};
use suit_core::{Error, Millis, Result};

use crate::open::db_err;

/// One embedded SQL migration. Statements are separated by drizzle-kit's
/// `--> statement-breakpoint` marker, exactly as in v1.
#[derive(Debug, Clone, Copy)]
pub struct Migration {
    pub id: &'static str,
    pub sql: &'static str,
}

include!(concat!(env!("OUT_DIR"), "/migrations.rs"));

const BREAKPOINT: &str = "--> statement-breakpoint";

/// Same tracking table as v1, so either application sees what the other applied.
pub(crate) async fn ensure_tracking(conn: &mut SqliteConnection) -> Result<()> {
    sqlx::raw_sql(
        "CREATE TABLE IF NOT EXISTS database_migrations (id TEXT PRIMARY KEY NOT NULL, applied_at INTEGER NOT NULL)",
    )
    .execute(&mut *conn)
    .await
    .map_err(db_err)?;
    Ok(())
}

pub(crate) async fn pending(conn: &mut SqliteConnection) -> Result<Vec<Migration>> {
    ensure_tracking(conn).await?;
    let applied: Vec<String> = sqlx::query_scalar("SELECT id FROM database_migrations")
        .fetch_all(&mut *conn)
        .await
        .map_err(db_err)?;
    for id in &applied {
        if !MIGRATIONS.iter().any(|m| m.id == id) {
            // A newer build touched this file: refuse instead of guessing.
            return Err(Error::integrity(format!(
                "database has unknown migration {id}"
            )));
        }
    }
    Ok(MIGRATIONS
        .iter()
        .filter(|m| !applied.iter().any(|a| a == m.id))
        .copied()
        .collect())
}

/// Applies each migration in its own transaction and records it, like v1.
pub(crate) async fn apply(
    conn: &mut SqliteConnection,
    todo: &[Migration],
    now: Millis,
) -> Result<()> {
    for m in todo {
        let mut tx = conn.begin().await.map_err(db_err)?;
        for stmt in m.sql.split(BREAKPOINT) {
            if !stmt.trim().is_empty() {
                sqlx::raw_sql(stmt)
                    .execute(&mut *tx)
                    .await
                    .map_err(|e| Error::integrity(format!("migration {} failed: {e}", m.id)))?;
            }
        }
        sqlx::query("INSERT INTO database_migrations (id, applied_at) VALUES (?, ?)")
            .bind(m.id)
            .bind(now)
            .execute(&mut *tx)
            .await
            .map_err(db_err)?;
        tx.commit().await.map_err(db_err)?;
    }
    Ok(())
}
