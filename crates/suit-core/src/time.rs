use std::time::{SystemTime, UNIX_EPOCH};

/// Milliseconds since the Unix epoch, UTC — the timestamp unit of every table.
pub type Millis = i64;

/// Current wall-clock time in milliseconds.
pub fn now_millis() -> Millis {
    let elapsed = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("system clock is before 1970");
    i64::try_from(elapsed.as_millis()).expect("timestamp fits in i64")
}
