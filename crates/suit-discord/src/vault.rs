//! OS credential-store persistence for Discord webhooks.
//!
//! Mirrors `crates/suit-twitch/src/auth/vault.rs`: on Windows the secret lives
//! strictly in Windows Credential Manager keyed by profile environment and
//! installation generation (`suit.discord.v1.{profile}{suffix}`). No plaintext
//! file or SQLite fallback exists.

use suit_core::DataEnvironment;
use tokio::sync::Mutex;
use uuid::Uuid;
use zeroize::Zeroizing;

use crate::DiscordError;

/// Canonical OS vault entry name scoped by profile and installation generation.
pub fn vault_key(environment: DataEnvironment, generation: Option<Uuid>) -> String {
    let profile = match environment {
        DataEnvironment::Demo => "demo",
        DataEnvironment::Production => "production",
    };
    let suffix = generation.map(|id| format!(".{id}")).unwrap_or_default();
    format!("suit.discord.v1.{profile}{suffix}")
}

/// Platform or in-memory secret backend for Discord webhook URLs.
pub enum Vault {
    #[cfg(windows)]
    Windows(String),
    #[cfg(not(windows))]
    Unsupported,
    /// In-memory vault for isolated unit and integration tests.
    Memory {
        data: Mutex<Option<Zeroizing<Vec<u8>>>>,
        fail: bool,
    },
}

impl Vault {
    /// Creates the OS vault backend for the given profile and generation.
    pub fn platform(environment: DataEnvironment, generation: Option<Uuid>) -> Self {
        let name = vault_key(environment, generation);
        #[cfg(windows)]
        {
            Self::Windows(name)
        }
        #[cfg(not(windows))]
        {
            let _ = name;
            Self::Unsupported
        }
    }

    /// Creates an isolated in-memory vault for automated tests.
    pub fn memory() -> Self {
        Self::Memory {
            data: Mutex::new(None),
            fail: false,
        }
    }

    /// Creates an in-memory vault that always returns a storage error (tests).
    pub fn failing_memory() -> Self {
        Self::Memory {
            data: Mutex::new(None),
            fail: true,
        }
    }

    /// Whether the current platform vault backend can store secrets.
    pub fn is_supported(&self) -> bool {
        match self {
            #[cfg(windows)]
            Self::Windows(_) => true,
            #[cfg(not(windows))]
            Self::Unsupported => false,
            Self::Memory { .. } => true,
        }
    }

    /// Loads the stored webhook bytes, if present.
    pub async fn load(&self) -> Result<Option<Zeroizing<Vec<u8>>>, DiscordError> {
        match self {
            Self::Memory { data, fail } => {
                if *fail {
                    return Err(DiscordError::VaultStorage);
                }
                Ok(data.lock().await.clone())
            }
            #[cfg(not(windows))]
            Self::Unsupported => Err(DiscordError::VaultUnsupported),
            #[cfg(windows)]
            Self::Windows(name) => {
                let name = name.clone();
                tokio::task::spawn_blocking(move || {
                    let entry = keyring::Entry::new(&name, "discord")
                        .map_err(|_| DiscordError::VaultStorage)?;
                    match entry.get_secret() {
                        Ok(bytes) => Ok(Some(Zeroizing::new(bytes))),
                        Err(keyring::Error::NoEntry) => Ok(None),
                        Err(_) => Err(DiscordError::VaultStorage),
                    }
                })
                .await
                .map_err(|_| DiscordError::VaultStorage)?
            }
        }
    }

    /// Saves the webhook bytes into the OS vault.
    pub async fn save(&self, data: Zeroizing<Vec<u8>>) -> Result<(), DiscordError> {
        if data.len() > 2048 {
            return Err(DiscordError::VaultStorage);
        }
        match self {
            Self::Memory { data: dest, fail } => {
                if *fail {
                    return Err(DiscordError::VaultStorage);
                }
                *dest.lock().await = Some(data);
                Ok(())
            }
            #[cfg(not(windows))]
            Self::Unsupported => Err(DiscordError::VaultUnsupported),
            #[cfg(windows)]
            Self::Windows(name) => {
                let name = name.clone();
                tokio::task::spawn_blocking(move || {
                    let entry = keyring::Entry::new(&name, "discord")
                        .map_err(|_| DiscordError::VaultStorage)?;
                    entry
                        .set_secret(&data)
                        .map_err(|_| DiscordError::VaultStorage)
                })
                .await
                .map_err(|_| DiscordError::VaultStorage)?
            }
        }
    }

    /// Deletes the webhook entry from the OS vault (idempotent if absent).
    pub async fn delete(&self) -> Result<(), DiscordError> {
        match self {
            Self::Memory { data: dest, fail } => {
                if *fail {
                    return Err(DiscordError::VaultStorage);
                }
                *dest.lock().await = None;
                Ok(())
            }
            #[cfg(not(windows))]
            Self::Unsupported => Err(DiscordError::VaultUnsupported),
            #[cfg(windows)]
            Self::Windows(name) => {
                let name = name.clone();
                tokio::task::spawn_blocking(move || {
                    let entry = keyring::Entry::new(&name, "discord")
                        .map_err(|_| DiscordError::VaultStorage)?;
                    match entry.delete_credential() {
                        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
                        Err(_) => Err(DiscordError::VaultStorage),
                    }
                })
                .await
                .map_err(|_| DiscordError::VaultStorage)?
            }
        }
    }
}
