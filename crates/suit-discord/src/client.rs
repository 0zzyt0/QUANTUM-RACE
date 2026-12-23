//! Real Discord webhook delivery with strict DEMO guard, timeout, no-redirect
//! policy, and full secret redaction.

use std::path::PathBuf;
use std::time::Duration;

use reqwest::header::CONTENT_TYPE;
use serde::Serialize;
use serde_json::json;
use suit_core::{DataEnvironment, Millis, now_millis};
use tokio::sync::Mutex;
use uuid::Uuid;
use zeroize::Zeroizing;

use crate::DiscordError;
use crate::store::{DiscordFlags, flags_path, load_flags, save_flags};
use crate::validate::{ValidatedWebhook, redact_error};
use crate::vault::Vault;

const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);

/// Public event payload for a Discord announcement (never carries viewer IDs
/// or credentials).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Announcement {
    Test,
    GiveawayCreated {
        name: String,
        prize_label: String,
        entry_command: String,
        is_public: bool,
    },
    GiveawayWinner {
        name: String,
        prize_label: String,
        winner_display_name: String,
    },
    StreamLive {
        channel: String,
    },
}

/// Safe, redacted delivery outcome returned to the desktop UI.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeliveryOutcome {
    pub delivered: bool,
    pub simulated: bool,
    pub status_code: Option<u16>,
    pub message: String,
    pub at_ms: Millis,
}

/// Safe status snapshot returned to the renderer (never holds raw secrets).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscordStatus {
    pub environment: DataEnvironment,
    pub vault_supported: bool,
    pub configured: bool,
    pub masked_webhook: Option<String>,
    pub flags: DiscordFlags,
    pub sending_enabled: bool,
    pub last_delivery: Option<DeliveryOutcome>,
    pub last_error: Option<String>,
}

struct RuntimeState {
    flags: DiscordFlags,
    last_delivery: Option<DeliveryOutcome>,
    last_error: Option<String>,
}

/// Per-profile Discord webhook service.
pub struct DiscordService {
    environment: DataEnvironment,
    flags_file: PathBuf,
    vault: Vault,
    http: reqwest::Client,
    state: Mutex<RuntimeState>,
    #[cfg(test)]
    endpoint_override: Option<String>,
}

impl DiscordService {
    /// Creates a profile-scoped service using the OS secure vault.
    pub fn for_profile(
        connection_dir: PathBuf,
        environment: DataEnvironment,
        generation: Option<Uuid>,
    ) -> Self {
        let vault = Vault::platform(environment, generation);
        Self::with_vault(connection_dir, environment, vault)
    }

    /// Creates a service backed by an explicit vault (used in tests).
    pub fn with_vault(
        connection_dir: PathBuf,
        environment: DataEnvironment,
        vault: Vault,
    ) -> Self {
        let flags_file = flags_path(&connection_dir, environment);
        let flags = load_flags(&flags_file).unwrap_or_default();
        let http = reqwest::Client::builder()
            .timeout(REQUEST_TIMEOUT)
            .redirect(reqwest::redirect::Policy::none())
            .user_agent("SUIT-QuantumPlay/0.1")
            .build()
            .expect("reqwest client with rustls");
        Self {
            environment,
            flags_file,
            vault,
            http,
            state: Mutex::new(RuntimeState {
                flags,
                last_delivery: None,
                last_error: None,
            }),
            #[cfg(test)]
            endpoint_override: None,
        }
    }

    #[cfg(test)]
    pub(crate) fn with_endpoint_override(mut self, endpoint: String) -> Self {
        self.endpoint_override = Some(endpoint);
        self
    }

    /// Returns current masked status and persistent announcement flags.
    pub async fn status(&self) -> Result<DiscordStatus, DiscordError> {
        let masked_webhook = match self.load_validated_webhook().await {
            Ok(Some(w)) => Some(w.masked()),
            Ok(None) => None,
            Err(DiscordError::VaultUnsupported) => None,
            Err(e) => return Err(e),
        };
        let state = self.state.lock().await;
        Ok(DiscordStatus {
            environment: self.environment,
            vault_supported: self.vault.is_supported(),
            configured: masked_webhook.is_some(),
            masked_webhook,
            flags: state.flags,
            sending_enabled: self.environment == DataEnvironment::Production,
            last_delivery: state.last_delivery.clone(),
            last_error: state.last_error.clone(),
        })
    }

    /// Strictly validates and saves a webhook URL in the OS vault.
    pub async fn save_webhook(&self, raw_url: &str) -> Result<DiscordStatus, DiscordError> {
        let validated = ValidatedWebhook::parse(raw_url)?;
        let bytes = Zeroizing::new(validated.as_secret_url().as_bytes().to_vec());
        self.vault.save(bytes).await?;
        {
            let mut state = self.state.lock().await;
            state.last_error = None;
        }
        self.status().await
    }

    /// Deletes any stored webhook URL from the OS vault.
    pub async fn delete_webhook(&self) -> Result<DiscordStatus, DiscordError> {
        self.vault.delete().await?;
        {
            let mut state = self.state.lock().await;
            state.last_delivery = None;
            state.last_error = None;
        }
        self.status().await
    }

    /// Persists announcement flags atomically to `discord.<profile>.json`.
    pub async fn set_flags(&self, flags: DiscordFlags) -> Result<DiscordStatus, DiscordError> {
        save_flags(&self.flags_file, flags)?;
        {
            let mut state = self.state.lock().await;
            state.flags = flags;
        }
        self.status().await
    }

    /// Sends a test webhook post (simulated with zero HTTP in DEMO; real HTTPS
    /// POST in PRODUCTION).
    pub async fn send_test(&self) -> Result<DeliveryOutcome, DiscordError> {
        let webhook = self
            .load_validated_webhook()
            .await?
            .ok_or(DiscordError::NotConfigured)?;
        self.deliver(&webhook, Announcement::Test).await
    }

    /// Sends an event-driven announcement when in PRODUCTION, configured, and
    /// the matching flag is enabled. In DEMO, strictly performs zero HTTP calls.
    pub async fn announce(&self, event: Announcement) -> Result<DeliveryOutcome, DiscordError> {
        let flags = self.state.lock().await.flags;
        let allowed_by_flag = match &event {
            Announcement::Test => true,
            Announcement::GiveawayCreated { .. } => flags.giveaway_created,
            Announcement::GiveawayWinner { .. } => flags.giveaway_winner,
            Announcement::StreamLive { .. } => flags.stream_live,
        };
        if !allowed_by_flag {
            return Ok(DeliveryOutcome {
                delivered: false,
                simulated: false,
                status_code: None,
                message: "Announcement disabled by operator flag".to_owned(),
                at_ms: now_millis(),
            });
        }
        if self.environment == DataEnvironment::Demo {
            return Ok(DeliveryOutcome {
                delivered: false,
                simulated: true,
                status_code: None,
                message: "DEMO profile: real Discord delivery is disabled".to_owned(),
                at_ms: now_millis(),
            });
        }
        let Some(webhook) = self.load_validated_webhook().await? else {
            return Ok(DeliveryOutcome {
                delivered: false,
                simulated: false,
                status_code: None,
                message: "No Discord webhook configured".to_owned(),
                at_ms: now_millis(),
            });
        };
        self.deliver(&webhook, event).await
    }

    async fn load_validated_webhook(&self) -> Result<Option<ValidatedWebhook>, DiscordError> {
        let Some(raw_bytes) = self.vault.load().await? else {
            return Ok(None);
        };
        let raw_text = Zeroizing::new(
            String::from_utf8(raw_bytes.to_vec()).map_err(|_| DiscordError::InvalidWebhook)?,
        );
        let parsed = ValidatedWebhook::parse(&raw_text)?;
        Ok(Some(parsed))
    }

    async fn deliver(
        &self,
        webhook: &ValidatedWebhook,
        event: Announcement,
    ) -> Result<DeliveryOutcome, DiscordError> {
        // Hard environment barrier: DEMO must NEVER perform real HTTP to Discord.
        if self.environment == DataEnvironment::Demo {
            let outcome = DeliveryOutcome {
                delivered: false,
                simulated: true,
                status_code: None,
                message: "DEMO profile: real Discord HTTP delivery is blocked (simulated OK)"
                    .to_owned(),
                at_ms: now_millis(),
            };
            let mut state = self.state.lock().await;
            state.last_delivery = Some(outcome.clone());
            state.last_error = None;
            return Ok(outcome);
        }

        let body = serde_json::to_vec(&build_embed_payload(&event))
            .map_err(|_| DiscordError::DeliveryFailed("Could not serialize payload".to_owned()))?;

        #[cfg(test)]
        let target_url = self
            .endpoint_override
            .as_deref()
            .unwrap_or_else(|| webhook.as_secret_url());
        #[cfg(not(test))]
        let target_url = webhook.as_secret_url();

        let response = self
            .http
            .post(target_url)
            .header(CONTENT_TYPE, "application/json")
            .body(body)
            .send()
            .await;

        match response {
            Ok(resp) => {
                let code = resp.status().as_u16();
                if resp.status().is_success() {
                    let outcome = DeliveryOutcome {
                        delivered: true,
                        simulated: false,
                        status_code: Some(code),
                        message: format!("Delivered to Discord (HTTP {code})"),
                        at_ms: now_millis(),
                    };
                    let mut state = self.state.lock().await;
                    state.last_delivery = Some(outcome.clone());
                    state.last_error = None;
                    return Ok(outcome);
                }
                let reason = format!("Discord rejected the webhook request (HTTP {code})");
                let safe = redact_error(&reason, Some(webhook));
                tracing::warn!(
                    status = code,
                    webhook = %webhook.masked(),
                    "Discord webhook delivery rejected"
                );
                let mut state = self.state.lock().await;
                state.last_error = Some(safe.clone());
                Err(DiscordError::DeliveryFailed(safe))
            }
            Err(err) => {
                let raw_summary = if err.is_timeout() {
                    "Discord request timed out".to_owned()
                } else {
                    format!("Network error delivering to Discord: {err}")
                };
                let safe = redact_error(&raw_summary, Some(webhook));
                tracing::warn!(
                    webhook = %webhook.masked(),
                    error = %safe,
                    "Discord webhook network error"
                );
                let mut state = self.state.lock().await;
                state.last_error = Some(safe.clone());
                Err(DiscordError::DeliveryFailed(safe))
            }
        }
    }
}

fn build_embed_payload(event: &Announcement) -> serde_json::Value {
    match event {
        Announcement::Test => json!({
            "username": "SUIT // QUANTUM PLAY!",
            "embeds": [{
                "title": "SUIT · Enlace de Discord verificado",
                "description": "Comunicación operativa desde SUIT - QUANTUM PLAY! (perfil PRODUCCIÓN).",
                "color": 0x0038_bdf8_u32
            }]
        }),
        Announcement::GiveawayCreated {
            name,
            prize_label,
            entry_command,
            is_public,
        } => {
            let mode = if *is_public {
                "Público (sin Tickets)"
            } else {
                "Mensual (con Tickets)"
            };
            json!({
                "username": "SUIT // QUANTUM PLAY!",
                "embeds": [{
                    "title": format!("Nuevo sorteo abierto: {name}"),
                    "description": format!("Participa en el chat de Twitch con `{entry_command}`."),
                    "color": 0x00fb_bf24_u32,
                    "fields": [
                        { "name": "Premio", "value": prize_label, "inline": true },
                        { "name": "Modalidad", "value": mode, "inline": true }
                    ]
                }]
            })
        }
        Announcement::GiveawayWinner {
            name,
            prize_label,
            winner_display_name,
        } => json!({
            "username": "SUIT // QUANTUM PLAY!",
            "embeds": [{
                "title": format!("Ganador del sorteo: {name}"),
                "description": format!("¡Enhorabuena a **{winner_display_name}**!"),
                "color": 0x0010_b981_u32,
                "fields": [
                    { "name": "Premio", "value": prize_label, "inline": true }
                ]
            }]
        }),
        Announcement::StreamLive { channel } => json!({
            "username": "SUIT // QUANTUM PLAY!",
            "embeds": [{
                "title": "¡Directo iniciado en Twitch!",
                "description": format!("Arranca la misión en directo en https://twitch.tv/{channel}"),
                "color": 0x00a8_55f7_u32
            }]
        }),
    }
}
