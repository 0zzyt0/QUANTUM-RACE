//! In-memory rate limits (port of v1 `Cooldowns` and `OutboundQueue`). Time is
//! passed in by the caller, so the behaviour is deterministic and testable.

use std::collections::{HashMap, VecDeque};

use suit_core::Millis;

use crate::parse::Command;

/// Per viewer and command: at most one reply every `window` ms.
#[derive(Debug)]
pub struct Cooldowns {
    window: Millis,
    last: HashMap<(String, Command), Millis>,
}

impl Cooldowns {
    pub fn new(window: Millis) -> Self {
        Self {
            window,
            last: HashMap::new(),
        }
    }

    pub fn allow(&mut self, user: &str, command: Command, now: Millis) -> bool {
        let key = (user.to_owned(), command);
        if self.last.get(&key).is_some_and(|t| now - t < self.window) {
            return false;
        }
        self.last.insert(key, now);
        if self.last.len() > 20_000 {
            let window = self.window;
            self.last.retain(|_, t| now - *t < window);
        }
        true
    }
}

/// Quarantine notices: at most one per viewer every 10 minutes (ADR-0023 §4).
pub const QUARANTINE_NOTICE_EVERY: Millis = 10 * 60 * 1000;

/// Where a message goes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Delivery {
    /// A chat message, threaded as a reply to `reply_to` when given.
    Chat { reply_to: Option<String> },
    /// A whisper to the Twitch user id; if the whisper fails, send it to chat
    /// as a reply to `fallback_reply_to` (owner decision).
    Whisper {
        to_user_id: String,
        fallback_reply_to: Option<String>,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Priority {
    Announce,
    Reply,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Outgoing {
    pub text: String,
    pub delivery: Delivery,
    pub priority: Priority,
    /// Dropped if it could not be sent by then.
    pub expires_at: Millis,
}

/// Outbound chat queue under Twitch's limit for a non-moderator bot
/// (20 messages / 30 s): 15 per 30 s, at most 20 queued, announcements first.
#[derive(Debug)]
pub struct OutboundQueue {
    queue: VecDeque<Outgoing>,
    sent: VecDeque<Millis>,
    per_window: usize,
    window: Millis,
    max: usize,
    pub dropped: u64,
}

impl Default for OutboundQueue {
    fn default() -> Self {
        Self::new(15, 30_000, 20)
    }
}

impl OutboundQueue {
    pub fn new(per_window: usize, window: Millis, max: usize) -> Self {
        Self {
            queue: VecDeque::new(),
            sent: VecDeque::new(),
            per_window,
            window,
            max,
            dropped: 0,
        }
    }

    pub fn push(
        &mut self,
        text: String,
        delivery: Delivery,
        priority: Priority,
        now: Millis,
        ttl: Millis,
    ) {
        let msg = Outgoing {
            text,
            delivery,
            priority,
            expires_at: now + ttl,
        };
        // Stable: after the last message of the same or higher priority.
        let at = self
            .queue
            .iter()
            .rposition(|q| q.priority <= priority)
            .map_or(0, |i| i + 1);
        self.queue.insert(at, msg);
        while self.queue.len() > self.max {
            let i = self
                .queue
                .iter()
                .rposition(|q| q.priority == Priority::Reply)
                .unwrap_or(self.queue.len() - 1);
            self.queue.remove(i);
            self.dropped += 1;
        }
    }

    /// The next message that may be sent now, if any.
    pub fn next(&mut self, now: Millis) -> Option<Outgoing> {
        let before = self.queue.len();
        self.queue.retain(|q| q.expires_at > now);
        self.dropped += (before - self.queue.len()) as u64;
        while self.sent.front().is_some_and(|t| now - t >= self.window) {
            self.sent.pop_front();
        }
        if self.sent.len() >= self.per_window {
            return None;
        }
        let msg = self.queue.pop_front()?;
        self.sent.push_back(now);
        Some(msg)
    }

    /// Put back a message that [`next`](Self::next) returned but that could
    /// not be sent. It does not count against the rate window.
    pub fn requeue(&mut self, msg: Outgoing, now: Millis) {
        self.sent.pop_back();
        if msg.expires_at > now {
            self.queue.push_front(msg);
        } else {
            self.dropped += 1;
        }
    }

    /// After a rate-limit refusal: stop sending for one full window.
    pub fn back_off(&mut self, now: Millis) {
        self.sent = std::iter::repeat_n(now, self.per_window).collect();
    }

    pub fn len(&self) -> usize {
        self.queue.len()
    }

    pub fn is_empty(&self) -> bool {
        self.queue.is_empty()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_requeued_message_is_not_counted_as_sent() {
        let mut q = OutboundQueue::new(1, 30_000, 5);
        let chat = Delivery::Chat { reply_to: None };
        q.push("a".into(), chat.clone(), Priority::Reply, 0, 10_000);
        let out = q.next(0).unwrap();
        q.requeue(out, 0);
        assert_eq!(q.next(1).unwrap().text, "a");
        q.push("b".into(), chat, Priority::Reply, 1, 10);
        let out = q.next(40_000);
        assert!(out.is_none(), "expired before it could be sent");
        assert_eq!(q.dropped, 1);
    }

    fn chat() -> Delivery {
        Delivery::Chat { reply_to: None }
    }

    #[test]
    fn cooldowns_are_per_viewer_and_command() {
        let mut c = Cooldowns::new(10_000);
        assert!(c.allow("1", Command::Wallet, 0));
        assert!(!c.allow("1", Command::Wallet, 9_999));
        assert!(c.allow("1", Command::Redeem, 5));
        assert!(c.allow("2", Command::Wallet, 5));
        assert!(c.allow("1", Command::Wallet, 10_000));
    }

    #[test]
    fn queue_respects_rate_priority_size_and_expiry() {
        let mut q = OutboundQueue::new(2, 30_000, 3);
        q.push("r1".into(), chat(), Priority::Reply, 0, 20_000);
        q.push("r2".into(), chat(), Priority::Reply, 0, 20_000);
        q.push("a1".into(), chat(), Priority::Announce, 0, 20_000);
        q.push("r3".into(), chat(), Priority::Reply, 0, 20_000);
        assert_eq!(q.dropped, 1, "the newest reply is dropped when full");
        assert_eq!(q.next(0).unwrap().text, "a1");
        assert_eq!(q.next(1).unwrap().text, "r1");
        assert_eq!(q.next(2), None, "2 per window");
        assert_eq!(q.next(20_001), None, "r2 expired");
        assert_eq!(q.dropped, 2);
        q.push("r4".into(), chat(), Priority::Reply, 30_000, 20_000);
        assert_eq!(q.next(30_000).unwrap().text, "r4");
        q.back_off(30_001);
        q.push("r5".into(), chat(), Priority::Reply, 30_001, 60_000);
        assert_eq!(q.next(59_000), None);
        assert_eq!(q.next(60_001).unwrap().text, "r5");
    }
}
