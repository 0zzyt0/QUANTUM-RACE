use serde::Serialize;

/// Error codes. The first group mirrors `DomainError` codes of QUANTUM PLAY v1
/// (`packages/shared/src/errors.ts`); the second group is new in SUIT.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ErrorCode {
    InvalidArgument,
    IntegrityError,
    DemoOnly,
    ProductionOnly,
    NotFound,
    Conflict,
    DuplicateEvent,
    NegativeBalance,
    InsufficientQp,
    OutOfRange,
    InvalidStateTransition,
    EarningPaused,
    AuditReasonRequired,
    // SUIT
    NotFollower,
    Quarantined,
    Blacklisted,
    GameActive,
    LobbyClosed,
    /// Storage or I/O failure that is not a domain rule.
    Internal,
}

/// The one error type crossing crate and IPC boundaries (ADR-0023 §3, §7).
#[derive(Debug, Clone, thiserror::Error, Serialize)]
#[error("{code:?}: {message}")]
pub struct Error {
    pub code: ErrorCode,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<serde_json::Value>,
}

pub type Result<T> = std::result::Result<T, Error>;

impl Error {
    pub fn new(code: ErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            details: None,
        }
    }

    pub fn with_details(mut self, details: serde_json::Value) -> Self {
        self.details = Some(details);
        self
    }

    pub fn internal(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::Internal, message)
    }

    pub fn integrity(message: impl Into<String>) -> Self {
        Self::new(ErrorCode::IntegrityError, message)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serializes_codes_like_v1() {
        let e = Error::new(ErrorCode::DemoOnly, "x");
        let json = serde_json::to_value(&e).unwrap();
        assert_eq!(json["code"], "DEMO_ONLY");
        assert!(json.get("details").is_none());
    }
}
