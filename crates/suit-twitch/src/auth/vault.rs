//! One atomic record per app and environment. Disconnect removes the tokens
//! while retaining both permanent IDs. No file or plaintext fallback.
use super::{Error, Result};

pub(super) enum Vault {
    #[cfg(windows)]
    Windows(String),
    #[cfg(test)]
    Memory { data: Option<Vec<u8>>, fail: bool },
    #[cfg(not(windows))]
    Unsupported,
}

impl Vault {
    pub fn platform(name: String) -> Self {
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

    pub async fn load(&self) -> Result<Option<Vec<u8>>> {
        match self {
            #[cfg(test)]
            Self::Memory { data, .. } => Ok(data.clone()),
            #[cfg(not(windows))]
            Self::Unsupported => Err(Error::Storage),
            #[cfg(windows)]
            Self::Windows(name) => {
                let name = name.clone();
                tokio::task::spawn_blocking(move || {
                    let entry = keyring::Entry::new(&name, "twitch").map_err(|_| Error::Storage)?;
                    match entry.get_secret() {
                        Ok(data) => Ok(Some(data)),
                        Err(keyring::Error::NoEntry) => Ok(None),
                        Err(_) => Err(Error::Storage),
                    }
                })
                .await
                .map_err(|_| Error::Storage)?
            }
        }
    }

    pub async fn save(&mut self, data: zeroize::Zeroizing<Vec<u8>>) -> Result<()> {
        if data.len() > 2560 {
            return Err(Error::Storage);
        }
        match self {
            #[cfg(test)]
            Self::Memory { data: dest, fail } => {
                if *fail {
                    return Err(Error::Storage);
                }
                *dest = Some(data.to_vec());
                Ok(())
            }
            #[cfg(not(windows))]
            Self::Unsupported => Err(Error::Storage),
            #[cfg(windows)]
            Self::Windows(name) => {
                let name = name.clone();
                tokio::task::spawn_blocking(move || {
                    let entry = keyring::Entry::new(&name, "twitch").map_err(|_| Error::Storage)?;
                    entry.set_secret(&data).map_err(|_| Error::Storage)
                })
                .await
                .map_err(|_| Error::Storage)?
            }
        }
    }
}
