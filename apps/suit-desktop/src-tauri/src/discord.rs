//! Profile-scoped Discord webhook host (`DISC-04`, SQP-060).
//!
//! Wraps `suit_discord::DiscordService` so the desktop shell can expose typed
//! IPC and fire-and-forget announcements on committed giveaway and stream
//! transitions without ever blocking or mutating the economy.

use std::path::PathBuf;
use std::sync::Arc;

use suit_core::{DataEnvironment, Error};
use suit_discord::{Announcement, DeliveryOutcome, DiscordFlags, DiscordService, DiscordStatus};
use uuid::Uuid;

#[derive(Clone)]
pub struct DiscordHub {
    service: Arc<DiscordService>,
}

impl DiscordHub {
    pub fn for_profile(
        connection_dir: PathBuf,
        environment: DataEnvironment,
        generation: Option<Uuid>,
    ) -> Self {
        Self {
            service: Arc::new(DiscordService::for_profile(
                connection_dir,
                environment,
                generation,
            )),
        }
    }

    pub async fn status(&self) -> Result<DiscordStatus, Error> {
        self.service.status().await.map_err(Into::into)
    }

    pub async fn save_webhook(&self, raw_url: &str) -> Result<DiscordStatus, Error> {
        self.service.save_webhook(raw_url).await.map_err(Into::into)
    }

    pub async fn delete_webhook(&self) -> Result<DiscordStatus, Error> {
        self.service.delete_webhook().await.map_err(Into::into)
    }

    pub async fn set_flags(&self, flags: DiscordFlags) -> Result<DiscordStatus, Error> {
        self.service.set_flags(flags).await.map_err(Into::into)
    }

    pub async fn send_test(&self) -> Result<DeliveryOutcome, Error> {
        self.service.send_test().await.map_err(Into::into)
    }

    pub fn notify_giveaway_created(&self, view: &suit_giveaway::store::View) {
        self.spawn_announcement(Announcement::GiveawayCreated {
            name: view.name.clone(),
            prize_label: view.prize_label.clone(),
            entry_command: view.entry_command.to_owned(),
            is_public: view.is_public,
        });
    }

    pub fn notify_giveaway_winner(&self, view: &suit_giveaway::store::View) {
        let Some(winner_display_name) = view.winner_display_name.clone() else {
            return;
        };
        self.spawn_announcement(Announcement::GiveawayWinner {
            name: view.name.clone(),
            prize_label: view.prize_label.clone(),
            winner_display_name,
        });
    }

    pub fn notify_stream_live(&self, channel: &str) {
        self.spawn_announcement(Announcement::StreamLive {
            channel: channel.to_owned(),
        });
    }

    fn spawn_announcement(&self, event: Announcement) {
        let service = self.service.clone();
        tokio::spawn(async move {
            if let Err(err) = service.announce(event).await {
                tracing::warn!(error = %err, "Discord announcement failed");
            }
        });
    }
}
