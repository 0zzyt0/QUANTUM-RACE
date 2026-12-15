//! Per-scope access keys (the v1 `?token=` scheme).
//!
//! Keys are secrets: they are never logged and `Debug` redacts them.

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;

use crate::OverlayError;
use crate::views::Scope;

/// Shortest accepted key (v1 rule).
pub const KEY_MIN_LEN: usize = 32;
/// Longest accepted key; longer candidates are rejected before hashing.
pub const KEY_MAX_LEN: usize = 256;

/// One key per [`Scope`], all distinct. Serialized as
/// `{"race": "...", "hud": "...", ...}`.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct OverlayKeys {
    race: String,
    hud: String,
    coin: String,
    banner: String,
    quiz: String,
    leaderboard: String,
    subalerts: String,
    mining: String,
    datahack: String,
}

impl std::fmt::Debug for OverlayKeys {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("OverlayKeys(***)")
    }
}

/// 32 bytes from the OS CSPRNG, base64url without padding (43 chars, as v1).
fn new_key() -> Result<String, OverlayError> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|_| OverlayError::Random)?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

fn digest(s: &[u8]) -> [u8; 32] {
    Sha256::digest(s).into()
}

impl OverlayKeys {
    /// A fresh key set from the OS random generator.
    pub fn generate() -> Result<Self, OverlayError> {
        Ok(OverlayKeys {
            race: new_key()?,
            hud: new_key()?,
            coin: new_key()?,
            banner: new_key()?,
            quiz: new_key()?,
            leaderboard: new_key()?,
            subalerts: new_key()?,
            mining: new_key()?,
            datahack: new_key()?,
        })
    }

    /// Builds a key set from stored or imported keys and checks it.
    pub fn from_scopes(get: impl Fn(Scope) -> String) -> Result<Self, OverlayError> {
        let keys = OverlayKeys {
            race: get(Scope::Race),
            hud: get(Scope::Hud),
            coin: get(Scope::Coin),
            banner: get(Scope::Banner),
            quiz: get(Scope::Quiz),
            leaderboard: get(Scope::Leaderboard),
            subalerts: get(Scope::Subalerts),
            mining: get(Scope::Mining),
            datahack: get(Scope::Datahack),
        };
        keys.validate()?;
        Ok(keys)
    }

    /// The key of one scope (to build OBS URLs; never log it).
    pub fn get(&self, scope: Scope) -> &str {
        match scope {
            Scope::Race => &self.race,
            Scope::Hud => &self.hud,
            Scope::Coin => &self.coin,
            Scope::Banner => &self.banner,
            Scope::Quiz => &self.quiz,
            Scope::Leaderboard => &self.leaderboard,
            Scope::Subalerts => &self.subalerts,
            Scope::Mining => &self.mining,
            Scope::Datahack => &self.datahack,
        }
    }

    /// Every key is 32–256 printable, URL-safe characters and no two
    /// scopes share a key.
    pub fn validate(&self) -> Result<(), OverlayError> {
        for (i, scope) in Scope::ALL.into_iter().enumerate() {
            let key = self.get(scope);
            let invalid = |reason| OverlayError::InvalidKey {
                scope: scope.as_str(),
                reason,
            };
            if key.len() < KEY_MIN_LEN {
                return Err(invalid("shorter than 32 characters"));
            }
            if key.len() > KEY_MAX_LEN {
                return Err(invalid("longer than 256 characters"));
            }
            // Keys travel in OBS URLs: only characters that need no escaping.
            if !key.bytes().all(|b| {
                b.is_ascii_alphanumeric() || b == b'-' || b == b'_' || b == b'.' || b == b'~'
            }) {
                return Err(invalid("not URL-safe"));
            }
            if Scope::ALL[..i].iter().any(|s| self.get(*s) == key) {
                return Err(invalid("same key as another scope"));
            }
        }
        Ok(())
    }

    /// The scope a presented key unlocks, compared in constant time over
    /// SHA-256 digests (so the length of a key does not leak either). Every
    /// scope is compared, whatever matches first.
    pub fn scope_of(&self, candidate: &str) -> Option<Scope> {
        if candidate.is_empty() || candidate.len() > KEY_MAX_LEN {
            return None;
        }
        let presented = digest(candidate.as_bytes());
        let mut found = None;
        for scope in Scope::ALL {
            let hit: bool = digest(self.get(scope).as_bytes()).ct_eq(&presented).into();
            if hit {
                found = Some(scope);
            }
        }
        found
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generated_keys_are_valid_distinct_and_unlock_their_scope() {
        let keys = OverlayKeys::generate().unwrap();
        keys.validate().unwrap();
        for scope in Scope::ALL {
            assert_eq!(keys.get(scope).len(), 43);
            assert_eq!(keys.scope_of(keys.get(scope)), Some(scope));
        }
        assert_ne!(keys, OverlayKeys::generate().unwrap());
        assert_eq!(keys.scope_of(""), None);
        assert_eq!(keys.scope_of("x"), None);
        assert_eq!(keys.scope_of(&"a".repeat(KEY_MAX_LEN + 1)), None);
        assert_eq!(format!("{keys:?}"), "OverlayKeys(***)");
    }

    #[test]
    fn bad_key_sets_are_refused() {
        let good = OverlayKeys::generate().unwrap();
        let with = |target: Scope, value: &str| {
            OverlayKeys::from_scopes(|s| {
                if s == target {
                    value.to_owned()
                } else {
                    good.get(s).to_owned()
                }
            })
        };
        assert!(with(Scope::Quiz, &"a".repeat(31)).is_err());
        assert!(with(Scope::Quiz, &"a".repeat(257)).is_err());
        assert!(with(Scope::Quiz, &format!("{}&x=1", "a".repeat(32))).is_err());
        assert!(with(Scope::Datahack, good.get(Scope::Race)).is_err());
        assert!(with(Scope::Quiz, &"a".repeat(32)).is_ok());
        assert!(serde_json::from_str::<OverlayKeys>("{}").is_err());
    }
}
