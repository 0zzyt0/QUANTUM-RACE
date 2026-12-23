//! Secret redaction and viewer-id pseudonymization (SQP-072).
//!
//! Every value that reaches the diagnostic log passes through here first, so
//! a token that leaks into an error message is masked before it touches disk.
//! The rules are deliberately broad: a masked value costs a little context, a
//! leaked credential costs an account.

use sha2::{Digest, Sha256};

pub const REDACTED: &str = "[REDACTED]";

/// Field names whose whole value is never written.
const SECRET_NAME_PARTS: &[&str] = &[
    "token",
    "secret",
    "password",
    "passwd",
    "authorization",
    "cookie",
    "webhook",
    "credential",
    "api_key",
    "apikey",
    "overlay_key",
    "private_key",
    "device_code",
];

/// Field names holding a Twitch user id: written as a stable pseudonym, since
/// AGENTS.md forbids publishing Twitch user ids and the export may be attached
/// to a public issue.
const USER_ID_NAMES: &[&str] = &[
    "user",
    "user_id",
    "viewer",
    "viewer_id",
    "twitch_id",
    "broadcaster_id",
    "bot_id",
    "winner",
    "winner_id",
];

/// Query-string / form keys whose value is masked inside free text.
const SECRET_KEYS: &[&str] = &[
    "access_token",
    "refresh_token",
    "id_token",
    "client_secret",
    "device_code",
    "token",
    "secret",
    "password",
    "key",
    "code",
];

/// Whether a field's value must be dropped entirely.
pub fn is_secret_name(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    n == "key" || n.ends_with("_key") || SECRET_NAME_PARTS.iter().any(|p| n.contains(p))
}

/// Whether a field holds a Twitch user id.
pub fn is_user_id_name(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    USER_ID_NAMES.contains(&n.as_str()) || n.ends_with("_user_id")
}

/// Stable, salted pseudonym for a viewer id (`v_` + 10 hex). The salt stays in
/// the log folder and is never exported, so the export cannot be reversed by
/// brute-forcing the (small) Twitch id space.
pub fn pseudonym(salt: &[u8], id: &str) -> String {
    let id = id.trim().trim_matches('"');
    if id.is_empty() {
        return String::new();
    }
    let mut h = Sha256::new();
    h.update(salt);
    h.update(b":");
    h.update(id.as_bytes());
    let digest = hex::encode(h.finalize());
    format!("v_{}", &digest[..10])
}

fn is_token_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '~' | '+' | '/' | '=')
}

/// Masks credentials inside free text: `oauth:…`, `Bearer …`/`OAuth …`
/// headers, Discord webhook URLs, `access_token=…`-style pairs (query strings,
/// forms, JSON) and bare Twitch-shaped tokens.
pub fn scrub(text: &str) -> String {
    let mut out = mask_webhooks(text);
    out = mask_after_prefix(&out, "oauth:", false);
    out = mask_after_prefix(&out, "bearer ", true);
    out = mask_after_prefix(&out, "oauth ", true);
    out = mask_key_values(&out);
    mask_bare_tokens(&out)
}

/// Replaces any `discord(app).com/api/webhooks/…` URL with a placeholder.
fn mask_webhooks(text: &str) -> String {
    let lower = text.to_ascii_lowercase();
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while let Some(rel) = lower[i..].find("/api/webhooks/") {
        let hit = i + rel;
        // Walk back to the start of the URL (scheme or whitespace/quote).
        let start = lower[..hit]
            .rfind(|c: char| c.is_whitespace() || matches!(c, '"' | '\'' | '(' | '<' | '='))
            .map_or(0, |p| p + 1);
        let start = start.max(i);
        let end = lower[hit..]
            .find(|c: char| c.is_whitespace() || matches!(c, '"' | '\'' | ')' | '>' | ','))
            .map_or(text.len(), |p| hit + p);
        out.push_str(&text[i..start]);
        out.push_str("[REDACTED_WEBHOOK_URL]");
        i = end;
    }
    out.push_str(&text[i..]);
    out
}

/// Masks the token that follows `prefix` (matched case-insensitively).
fn mask_after_prefix(text: &str, prefix: &str, needs_boundary: bool) -> String {
    let lower = text.to_ascii_lowercase();
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while let Some(rel) = lower[i..].find(prefix) {
        let hit = i + rel;
        let boundary_ok = !needs_boundary
            || hit == 0
            || !lower[..hit]
                .chars()
                .next_back()
                .is_some_and(|c| c.is_ascii_alphanumeric());
        let value_start = hit + prefix.len();
        let value_end = text[value_start..]
            .find(|c: char| !is_token_char(c))
            .map_or(text.len(), |p| value_start + p);
        if boundary_ok && value_end > value_start && text[value_start..value_end] != *REDACTED {
            out.push_str(&text[i..value_start]);
            out.push_str(REDACTED);
        } else {
            out.push_str(&text[i..value_end]);
        }
        i = value_end.max(value_start);
    }
    out.push_str(&text[i..]);
    out
}

/// Masks `key=value`, `key: value` and `"key":"value"` for secret keys.
fn mask_key_values(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    let mut copied = 0;
    while i < bytes.len() {
        // Find the start of an identifier.
        if !(bytes[i].is_ascii_alphabetic() || bytes[i] == b'_')
            || (i > 0 && (bytes[i - 1].is_ascii_alphanumeric() || bytes[i - 1] == b'_'))
        {
            i += 1;
            continue;
        }
        let key_end = text[i..]
            .find(|c: char| !(c.is_ascii_alphanumeric() || c == '_'))
            .map_or(text.len(), |p| i + p);
        let key = text[i..key_end].to_ascii_lowercase();
        if !SECRET_KEYS.contains(&key.as_str()) {
            i = key_end.max(i + 1);
            continue;
        }
        // Optional closing quote, then `=` or `:`, then spaces / opening quote.
        let mut j = key_end;
        if j < bytes.len() && bytes[j] == b'"' {
            j += 1;
        }
        // `code` and `key` are common words: only mask them as `code=…`.
        let colon_ok = !matches!(key.as_str(), "code" | "key");
        let sep = j < bytes.len() && (bytes[j] == b'=' || (colon_ok && bytes[j] == b':'));
        if !sep {
            i = key_end;
            continue;
        }
        j += 1;
        while j < bytes.len() && bytes[j] == b' ' {
            j += 1;
        }
        let quoted = j < bytes.len() && bytes[j] == b'"';
        if quoted {
            j += 1;
        }
        let value_end = if quoted {
            text[j..].find('"').map_or(text.len(), |p| j + p)
        } else {
            text[j..]
                .find(|c: char| !is_token_char(c))
                .map_or(text.len(), |p| j + p)
        };
        if value_end > j && text[j..value_end] != *REDACTED {
            out.push_str(&text[copied..j]);
            out.push_str(REDACTED);
            copied = value_end;
        }
        i = value_end.max(j);
    }
    out.push_str(&text[copied..]);
    out
}

/// Masks standalone words shaped like Twitch OAuth tokens and client secrets
/// (30 or 50 lowercase alphanumerics mixing letters and digits). Hex digests
/// (40/64 chars) and ids (digits only) are left alone.
fn mask_bare_tokens(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut word = String::new();
    let flush = |word: &mut String, out: &mut String| {
        let n = word.len();
        let shaped = (n == 30 || n == 50)
            && word
                .chars()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
            && word.chars().any(|c| c.is_ascii_digit())
            && word.chars().any(|c| c.is_ascii_lowercase());
        if shaped {
            out.push_str(REDACTED);
        } else {
            out.push_str(word);
        }
        word.clear();
    };
    for c in text.chars() {
        if c.is_ascii_alphanumeric() {
            word.push(c);
        } else {
            flush(&mut word, &mut out);
            out.push(c);
        }
    }
    flush(&mut word, &mut out);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn secret_field_names_are_recognized() {
        for n in [
            "token",
            "access_token",
            "client_secret",
            "webhook_url",
            "Authorization",
            "overlay_key",
            "key",
            "password",
        ] {
            assert!(is_secret_name(n), "{n}");
        }
        for n in ["user", "amount", "source", "topic", "keyboard", "monkey"] {
            assert!(!is_secret_name(n), "{n}");
        }
    }

    #[test]
    fn scrub_masks_irc_and_http_credentials() {
        let t = "PASS oauth:abc123def456 sent; header Authorization: Bearer xyz.987-_tok and OAuth q1w2e3";
        let s = scrub(t);
        assert!(!s.contains("abc123def456"), "{s}");
        assert!(!s.contains("xyz.987-_tok"), "{s}");
        assert!(!s.contains("q1w2e3"), "{s}");
        assert!(s.contains("oauth:[REDACTED]"), "{s}");
    }

    #[test]
    fn scrub_masks_discord_webhook_urls() {
        let t = "POST https://discord.com/api/webhooks/123456/AbC-dEf_ghi failed (status 404)";
        let s = scrub(t);
        assert_eq!(s, "POST [REDACTED_WEBHOOK_URL] failed (status 404)");
        let t = "url=\"https://discordapp.com/api/webhooks/1/x\"";
        assert!(!scrub(t).contains("webhooks/1/x"));
    }

    #[test]
    fn scrub_masks_key_value_pairs_in_queries_forms_and_json() {
        let t = "https://id.twitch.tv/oauth2/token?client_id=pub&client_secret=s3cr3t&code=c0de&grant_type=x";
        let s = scrub(t);
        assert!(!s.contains("s3cr3t") && !s.contains("c0de"), "{s}");
        assert!(s.contains("client_id=pub"), "client ids are public: {s}");
        let j = r#"{"access_token":"tok-1","refresh_token": "tok-2","expires_in":3600}"#;
        let s = scrub(j);
        assert!(!s.contains("tok-1") && !s.contains("tok-2"), "{s}");
        assert!(s.contains("\"expires_in\":3600"), "{s}");
        let e = "Error { code: Internal, message: \"x\" }";
        assert_eq!(scrub(e), e, "error codes stay readable");
    }

    #[test]
    fn scrub_masks_bare_twitch_shaped_tokens_but_not_hashes_or_ids() {
        let token = "0123456789abcdefghij0123456789";
        assert_eq!(token.len(), 30);
        assert_eq!(scrub(&format!("got {token} back")), "got [REDACTED] back");
        let sha = "a".repeat(32) + &"1".repeat(32);
        assert_eq!(scrub(&sha), sha);
        assert_eq!(scrub("user 123456789012"), "user 123456789012");
    }

    #[test]
    fn scrub_is_idempotent_and_leaves_plain_text_alone() {
        let plain = "Live gate OPEN (helix) generation=3 at 19:40, keyboard ok";
        assert_eq!(scrub(plain), plain);
        let once = scrub("oauth:abc token=xyz");
        assert_eq!(scrub(&once), once);
    }

    #[test]
    fn pseudonyms_are_stable_salted_and_hide_the_id() {
        let a = pseudonym(b"salt-a", "123456");
        assert_eq!(a, pseudonym(b"salt-a", "123456"));
        assert_ne!(a, pseudonym(b"salt-b", "123456"));
        assert_ne!(a, pseudonym(b"salt-a", "123457"));
        assert!(a.starts_with("v_") && a.len() == 12 && !a.contains("123456"));
        assert!(is_user_id_name("user_id") && is_user_id_name("target_user_id"));
        assert!(!is_user_id_name("login"));
    }
}
