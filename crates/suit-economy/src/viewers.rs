//! Viewer rows (`users`), port of v1 `upsertViewer`
//! (`packages/quantum-economy/src/viewers.ts`).

use sqlx::SqliteConnection;
use suit_core::{Millis, Result};

use crate::UserId;
use crate::db::{db_err, invalid};

/// What Twitch tells us about a chatter. Display names are untrusted.
#[derive(Debug, Clone)]
pub struct ViewerInput<'a> {
    pub twitch_user_id: &'a str,
    pub login: &'a str,
    pub display_name: &'a str,
    /// `None` keeps the stored follower flag (chat does not know it).
    pub is_follower: Option<bool>,
}

fn valid_twitch_id(id: &str) -> bool {
    (1..=20).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_digit())
}

fn valid_login(login: &str) -> bool {
    (1..=25).contains(&login.len())
        && login
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

/// Strips control characters and keeps at most 64 UTF-16 code units, as v1
/// (`replace(/\p{Cc}/gu, '').slice(0, 64) || login`).
fn clean_display_name(name: &str, login: &str) -> String {
    let mut out = String::new();
    let mut units = 0;
    for c in name.chars().filter(|c| !c.is_control()) {
        if units + c.len_utf16() > 64 {
            break;
        }
        units += c.len_utf16();
        out.push(c);
    }
    if out.is_empty() {
        login.to_owned()
    } else {
        out
    }
}

/// Creates or updates a viewer keyed by the permanent Twitch user id. An older
/// event never overwrites newer names, and anonymized rows stay anonymized.
pub async fn upsert_viewer(
    conn: &mut SqliteConnection,
    input: &ViewerInput<'_>,
    at: Millis,
) -> Result<UserId> {
    if !valid_twitch_id(input.twitch_user_id) {
        return Err(invalid("twitchUserId must be numeric"));
    }
    if !valid_login(input.login) {
        return Err(invalid("invalid Twitch login"));
    }
    let login = input.login.to_ascii_lowercase();
    let display_name = clean_display_name(input.display_name, &login);
    let existing: Option<(UserId, Option<i64>, i64)> =
        sqlx::query_as("SELECT id, anonymized_at, updated_at FROM users WHERE twitch_user_id = ?")
            .bind(input.twitch_user_id)
            .fetch_optional(&mut *conn)
            .await
            .map_err(db_err)?;
    if let Some((id, anonymized_at, updated_at)) = existing {
        if anonymized_at.is_some() || updated_at > at {
            return Ok(id);
        }
        sqlx::query(
            "UPDATE users SET login = ?, display_name = ?, is_follower = COALESCE(?, is_follower), updated_at = ? WHERE id = ?",
        )
        .bind(&login)
        .bind(&display_name)
        .bind(input.is_follower)
        .bind(at)
        .bind(id)
        .execute(&mut *conn)
        .await
        .map_err(db_err)?;
        return Ok(id);
    }
    let id = sqlx::query(
        "INSERT INTO users (twitch_user_id, login, display_name, is_follower, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(input.twitch_user_id)
    .bind(&login)
    .bind(&display_name)
    .bind(input.is_follower.unwrap_or(false))
    .bind(at)
    .bind(at)
    .execute(&mut *conn)
    .await
    .map_err(db_err)?
    .last_insert_rowid();
    Ok(id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn display_names_are_cleaned_like_v1() {
        assert_eq!(clean_display_name("Pi\u{7}lot\n", "pilot"), "Pilot");
        assert_eq!(clean_display_name("\u{1}", "pilot"), "pilot");
        let long = "😀".repeat(40);
        assert_eq!(clean_display_name(&long, "x").chars().count(), 32);
    }

    #[test]
    fn ids_and_logins() {
        assert!(valid_twitch_id("12345"));
        assert!(!valid_twitch_id("12a"));
        assert!(valid_login("Pilot_1"));
        assert!(!valid_login("pi lot"));
    }
}
