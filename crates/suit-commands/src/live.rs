//! The live gate for redemptions (owner decision, 2026-12-14: canjes only
//! while the stream is live and the app is open).
//!
//! A redemption is allowed only inside one **uninterrupted, verified live
//! observation** (a [`LiveWindow::Open`] generation): the message must have
//! been sent at or after the observation started, and the same generation
//! must still be open right before the transaction commits. A plain boolean
//! read when a message is dequeued could spend across a stream boundary.

use std::sync::atomic::{AtomicU64, Ordering};

use suit_core::Millis;
use tokio::sync::watch;

/// The stream as the EventSub host last verified it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum LiveWindow {
    /// Offline or unknown: redemptions are refused.
    #[default]
    Closed,
    /// One uninterrupted observation. `since` is when it was verified (no
    /// backfill before it); every new observation gets a new generation.
    Open { generation: u64, since: Millis },
}

impl LiveWindow {
    pub fn is_open(self) -> bool {
        matches!(self, LiveWindow::Open { .. })
    }

    pub fn quiz_observation(self) -> Option<suit_games::quiz::Observation> {
        match self {
            Self::Open { generation, since } => {
                Some(suit_games::quiz::Observation { generation, since })
            }
            Self::Closed => None,
        }
    }

    /// The generation of the open observation, if any.
    pub fn generation(self) -> Option<u64> {
        match self {
            LiveWindow::Open { generation, .. } => Some(generation),
            LiveWindow::Closed => None,
        }
    }

    /// The generation that covers a message sent at `sent_at`: open, and
    /// opened no later than the message.
    pub fn covering(self, sent_at: Millis) -> Option<u64> {
        match self {
            LiveWindow::Open { generation, since } if sent_at >= since => Some(generation),
            _ => None,
        }
    }
}

/// The writer side, owned by the host. Each `open` is a new generation,
/// even for the same stream (a reconnect is a new observation).
pub struct LiveGate {
    tx: watch::Sender<LiveWindow>,
    next: AtomicU64,
}

impl Default for LiveGate {
    fn default() -> Self {
        Self::new()
    }
}

impl LiveGate {
    /// Closed until the host verifies the stream.
    pub fn new() -> Self {
        Self {
            tx: watch::Sender::new(LiveWindow::Closed),
            next: AtomicU64::new(1),
        }
    }

    /// A new verified observation starting at `since`.
    pub fn open(&self, since: Millis) -> LiveWindow {
        let window = LiveWindow::Open {
            generation: self.next.fetch_add(1, Ordering::SeqCst),
            since,
        };
        self.tx.send_replace(window);
        window
    }

    /// Offline, unknown, lost connection or shutdown.
    pub fn close(&self) {
        self.tx.send_if_modified(|w| {
            let was_open = w.is_open();
            *w = LiveWindow::Closed;
            was_open
        });
    }

    pub fn current(&self) -> LiveWindow {
        *self.tx.borrow()
    }

    pub fn subscribe(&self) -> watch::Receiver<LiveWindow> {
        self.tx.subscribe()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_observation_is_a_new_generation_and_covers_only_later_messages() {
        let gate = LiveGate::new();
        assert_eq!(gate.current(), LiveWindow::Closed);
        assert_eq!(gate.current().covering(5), None);
        let a = gate.open(100);
        assert_eq!(a.covering(99), None, "no backfill before verification");
        assert_eq!(a.covering(100), a.generation());
        gate.close();
        assert!(!gate.current().is_open());
        let b = gate.open(100);
        assert_ne!(
            a.generation(),
            b.generation(),
            "same stream, new observation"
        );
        let rx = gate.subscribe();
        assert_eq!(*rx.borrow(), b);
    }
}
