//! SUIT Discord webhook backend (SQP-060, ADR-0023).
//!
//! - Stores webhook secrets strictly in the OS credential vault keyed by
//!   profile and installation generation.
//! - Exposes only masked webhook representations to the desktop UI.
//! - Blocks real HTTP delivery in `DEMO` and redacts tokens from every error.

mod client;
mod store;
mod validate;
mod vault;

pub use client::{Announcement, DeliveryOutcome, DiscordService, DiscordStatus};
pub use store::{DiscordFlags, flags_path, load_flags, save_flags};
pub use validate::{ValidatedWebhook, mask_webhook_url, redact_error};
pub use vault::{Vault, vault_key};

/// Typed errors returned by `suit-discord` (never contain raw tokens).
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum DiscordError {
    #[error("Invalid Discord webhook URL (HTTPS discord.com webhook required)")]
    InvalidWebhook,
    #[error("No Discord webhook is configured for this profile")]
    NotConfigured,
    #[error("OS credential vault is not supported on this platform")]
    VaultUnsupported,
    #[error("Could not access the OS credential vault")]
    VaultStorage,
    #[error("Could not read or save Discord announcement settings")]
    ConfigStorage,
    #[error("{0}")]
    DeliveryFailed(String),
}

impl From<DiscordError> for suit_core::Error {
    fn from(value: DiscordError) -> Self {
        use suit_core::{Error, ErrorCode};
        match value {
            DiscordError::InvalidWebhook => {
                Error::new(ErrorCode::InvalidArgument, value.to_string())
            }
            DiscordError::NotConfigured => Error::new(ErrorCode::NotFound, value.to_string()),
            DiscordError::VaultUnsupported => {
                Error::new(ErrorCode::InvalidStateTransition, value.to_string())
            }
            DiscordError::VaultStorage
            | DiscordError::ConfigStorage
            | DiscordError::DeliveryFailed(_) => Error::internal(value.to_string()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use suit_core::DataEnvironment::{Demo, Production};
    use uuid::Uuid;
    use wiremock::matchers::{header, method};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    const SYNTHETIC_TOKEN: &str = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_TestToken";

    fn synthetic_webhook(host: &str) -> String {
        format!("https://{host}/api/webhooks/123456789012345678/{SYNTHETIC_TOKEN}")
    }

    #[test]
    fn validates_strict_https_discord_hosts_and_rejects_unsafe_urls() {
        for host in [
            "discord.com",
            "ptb.discord.com",
            "canary.discord.com",
            "discordapp.com",
        ] {
            let parsed = ValidatedWebhook::parse(&synthetic_webhook(host)).unwrap();
            assert_eq!(
                parsed.masked(),
                format!("https://{host}/api/webhooks/123456789012345678/••••••••")
            );
            assert!(!format!("{parsed:?}").contains(SYNTHETIC_TOKEN));
        }

        let bad_cases = [
            "",
            "http://discord.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz",
            "https://evil.example/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz",
            "https://discord.com.evil.example/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz",
            "https://user@discord.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz",
            "https://discord.com:443/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz",
            "https://discord.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz?wait=true",
            "https://discord.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz#frag",
            "https://discord.com/api/webhooks/12345/AbCdEfGhIjKlMnOpQrStUvWxYz",
            "https://discord.com/api/webhooks/123456789012345678/short",
            "https://discord.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz/extra",
        ];
        for bad in bad_cases {
            assert_eq!(
                ValidatedWebhook::parse(bad).unwrap_err(),
                DiscordError::InvalidWebhook,
                "expected rejection for {bad}"
            );
        }
    }

    #[test]
    fn masks_and_redacts_secrets_from_arbitrary_errors() {
        let url = synthetic_webhook("discord.com");
        let parsed = ValidatedWebhook::parse(&url).unwrap();
        assert_eq!(
            mask_webhook_url(&url),
            "https://discord.com/api/webhooks/123456789012345678/••••••••"
        );
        assert_eq!(mask_webhook_url("not-a-url-secret"), "••••••••");

        let raw_err = format!("error sending request for url ({url}) with token {SYNTHETIC_TOKEN}");
        let redacted = redact_error(&raw_err, Some(&parsed));
        assert!(!redacted.contains(SYNTHETIC_TOKEN));
        assert!(redacted.contains("••••••••"));

        let generic = "failed calling https://discord.com/api/webhooks/999999999999999999/OtherSecretToken1234567890";
        let redacted_generic = redact_error(generic, None);
        assert!(!redacted_generic.contains("OtherSecretToken1234567890"));
        assert!(redacted_generic.contains("/api/webhooks/999999999999999999/••••••••"));
    }

    #[test]
    fn vault_keys_are_isolated_by_profile_and_generation() {
        let g1 = Uuid::new_v4();
        let g2 = Uuid::new_v4();
        assert_eq!(vault_key(Demo, None), "suit.discord.v1.demo");
        assert_eq!(vault_key(Production, None), "suit.discord.v1.production");
        assert_ne!(vault_key(Demo, Some(g1)), vault_key(Production, Some(g1)));
        assert_ne!(
            vault_key(Production, Some(g1)),
            vault_key(Production, Some(g2))
        );
    }

    #[tokio::test]
    async fn demo_never_performs_http_even_when_configured_and_flags_enabled() {
        let server = MockServer::start().await;
        Mock::given(method("POST"))
            .respond_with(ResponseTemplate::new(204))
            .expect(0)
            .mount(&server)
            .await;

        let dir = tempfile::tempdir().unwrap();
        let svc = DiscordService::with_vault(dir.path().to_path_buf(), Demo, Vault::memory())
            .with_endpoint_override(format!(
                "{}/api/webhooks/123456789012345678/{SYNTHETIC_TOKEN}",
                server.uri()
            ));

        let st = svc
            .save_webhook(&synthetic_webhook("discord.com"))
            .await
            .unwrap();
        assert!(st.configured);
        assert!(!st.sending_enabled);
        assert_eq!(
            st.masked_webhook.as_deref(),
            Some("https://discord.com/api/webhooks/123456789012345678/••••••••")
        );

        let test_out = svc.send_test().await.unwrap();
        assert!(!test_out.delivered);
        assert!(test_out.simulated);

        let ann_out = svc
            .announce(Announcement::GiveawayCreated {
                name: "Sorteo".into(),
                prize_label: "Nave".into(),
                entry_command: "!registrar".into(),
                is_public: true,
            })
            .await
            .unwrap();
        assert!(!ann_out.delivered);
        assert!(ann_out.simulated);
    }

    #[tokio::test]
    async fn production_sends_real_http_respects_flags_and_persists_flags() {
        let server = MockServer::start().await;
        Mock::given(method("POST"))
            .and(header("content-type", "application/json"))
            .respond_with(ResponseTemplate::new(204))
            .expect(2)
            .mount(&server)
            .await;

        let dir = tempfile::tempdir().unwrap();
        let svc = DiscordService::with_vault(dir.path().to_path_buf(), Production, Vault::memory())
            .with_endpoint_override(format!(
                "{}/api/webhooks/123456789012345678/{SYNTHETIC_TOKEN}",
                server.uri()
            ));

        svc.save_webhook(&synthetic_webhook("discord.com"))
            .await
            .unwrap();

        // StreamLive is disabled by default -> 0 HTTP calls
        let skipped = svc
            .announce(Announcement::StreamLive {
                channel: "0zzyt0".into(),
            })
            .await
            .unwrap();
        assert!(!skipped.delivered);
        assert!(!skipped.simulated);

        // Test send -> 1st HTTP call
        let sent = svc.send_test().await.unwrap();
        assert!(sent.delivered);
        assert!(!sent.simulated);
        assert_eq!(sent.status_code, Some(204));

        // Persist flags with stream_live enabled and reload from disk
        let updated_flags = DiscordFlags {
            giveaway_created: false,
            giveaway_winner: true,
            stream_live: true,
        };
        let st = svc.set_flags(updated_flags).await.unwrap();
        assert_eq!(st.flags, updated_flags);

        let reloaded = load_flags(&flags_path(dir.path(), Production)).unwrap();
        assert_eq!(reloaded, updated_flags);
        let raw_json = std::fs::read_to_string(flags_path(dir.path(), Production)).unwrap();
        assert!(!raw_json.contains(SYNTHETIC_TOKEN));

        // Winner announcement -> 2nd HTTP call
        let winner = svc
            .announce(Announcement::GiveawayWinner {
                name: "Mensual".into(),
                prize_label: "Pack".into(),
                winner_display_name: "PilotoUno".into(),
            })
            .await
            .unwrap();
        assert!(winner.delivered);
        assert_eq!(winner.status_code, Some(204));

        // Delete webhook clears vault
        let after_del = svc.delete_webhook().await.unwrap();
        assert!(!after_del.configured);
        assert!(after_del.masked_webhook.is_none());
        assert_eq!(
            svc.send_test().await.unwrap_err(),
            DiscordError::NotConfigured
        );
    }

    #[tokio::test]
    async fn http_and_network_errors_are_redacted_without_leaking_token() {
        let server = MockServer::start().await;
        Mock::given(method("POST"))
            .respond_with(ResponseTemplate::new(401))
            .expect(1)
            .mount(&server)
            .await;

        let dir = tempfile::tempdir().unwrap();
        let svc = DiscordService::with_vault(dir.path().to_path_buf(), Production, Vault::memory())
            .with_endpoint_override(format!(
                "{}/api/webhooks/123456789012345678/{SYNTHETIC_TOKEN}",
                server.uri()
            ));
        svc.save_webhook(&synthetic_webhook("discord.com"))
            .await
            .unwrap();

        let err = svc.send_test().await.unwrap_err();
        let msg = err.to_string();
        assert!(msg.contains("401"));
        assert!(!msg.contains(SYNTHETIC_TOKEN));

        let st = svc.status().await.unwrap();
        assert!(st.last_error.as_deref().is_some_and(|e| e.contains("401")));
        assert!(
            !st.last_error
                .as_deref()
                .unwrap_or("")
                .contains(SYNTHETIC_TOKEN)
        );

        // Network failure to unreachable local port with token embedded in URL
        let broken =
            DiscordService::with_vault(dir.path().to_path_buf(), Production, Vault::memory())
                .with_endpoint_override(format!(
                    "http://127.0.0.1:1/api/webhooks/123456789012345678/{SYNTHETIC_TOKEN}"
                ));
        broken
            .save_webhook(&synthetic_webhook("discord.com"))
            .await
            .unwrap();
        let net_err = broken.send_test().await.unwrap_err().to_string();
        assert!(!net_err.contains(SYNTHETIC_TOKEN));

        // Failing vault never leaks or panics
        let bad_vault = DiscordService::with_vault(
            dir.path().to_path_buf(),
            Production,
            Vault::failing_memory(),
        );
        assert_eq!(
            bad_vault
                .save_webhook(&synthetic_webhook("discord.com"))
                .await
                .unwrap_err(),
            DiscordError::VaultStorage
        );
    }
}
