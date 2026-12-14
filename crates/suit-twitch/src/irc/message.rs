//! Twitch IRC lines: IRCv3 tags, `PRIVMSG` to chat lines, and safe outgoing
//! messages. Everything read from the socket is untrusted.

/// Longest line accepted from the server, tags included (Twitch sends < 4 KiB).
pub(crate) const MAX_LINE: usize = 8 * 1024;
/// Twitch's limit for one chat message, in characters.
pub const MAX_CHAT_CHARS: usize = 500;

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct IrcMessage {
    pub tags: Vec<(String, String)>,
    pub prefix: Option<String>,
    pub command: String,
    pub params: Vec<String>,
}

fn unescape_tag(v: &str) -> String {
    let mut out = String::with_capacity(v.len());
    let mut chars = v.chars();
    while let Some(c) = chars.next() {
        if c != '\\' {
            out.push(c);
            continue;
        }
        match chars.next() {
            Some(':') => out.push(';'),
            Some('s') => out.push(' '),
            Some('r') => out.push('\r'),
            Some('n') => out.push('\n'),
            Some(other) => out.push(other),
            // A lone trailing backslash is dropped (IRCv3).
            None => {}
        }
    }
    out
}

impl IrcMessage {
    /// Parses one line without its CR LF. `None` for an empty or broken line.
    pub fn parse(line: &str) -> Option<Self> {
        let mut rest = line.trim_end_matches(['\r', '\n']);
        let mut tags = Vec::new();
        if let Some(r) = rest.strip_prefix('@') {
            let (raw, after) = r.split_once(' ')?;
            for item in raw.split(';').filter(|t| !t.is_empty()) {
                let (k, v) = item.split_once('=').unwrap_or((item, ""));
                tags.push((k.to_owned(), unescape_tag(v)));
            }
            rest = after.trim_start_matches(' ');
        }
        let mut prefix = None;
        if let Some(r) = rest.strip_prefix(':') {
            let (p, after) = r.split_once(' ')?;
            prefix = Some(p.to_owned());
            rest = after.trim_start_matches(' ');
        }
        let (head, trailing) = match rest.split_once(" :") {
            Some((h, t)) => (h, Some(t)),
            None => (rest, None),
        };
        let mut words = head.split(' ').filter(|w| !w.is_empty());
        let command = words.next()?.to_ascii_uppercase();
        let mut params: Vec<String> = words.map(str::to_owned).collect();
        if let Some(t) = trailing {
            params.push(t.to_owned());
        } else if let Some(t) = rest.strip_prefix(':') {
            params.push(t.to_owned());
        }
        Some(Self {
            tags,
            prefix,
            command,
            params,
        })
    }

    pub fn tag(&self, key: &str) -> Option<&str> {
        self.tags
            .iter()
            .find(|(k, _)| k == key)
            .map(|(_, v)| v.as_str())
    }

    /// Nick from a `nick!user@host` prefix.
    fn nick(&self) -> Option<&str> {
        let p = self.prefix.as_deref()?;
        let nick = p.split('!').next()?;
        (!nick.is_empty()).then_some(nick)
    }
}

/// One chat message from the joined channel. Fields are as Twitch sent them;
/// the router validates them again.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ChatLine {
    /// IRC `id` tag: the idempotency key of anything the message triggers.
    pub message_id: String,
    /// Channel login, without `#`.
    pub channel: String,
    pub user_id: String,
    pub login: String,
    pub display_name: String,
    pub text: String,
    /// IRC `tmi-sent-ts`, milliseconds since the Unix epoch.
    pub sent_at: Option<i64>,
}

pub(crate) fn chat_line(m: &IrcMessage) -> Option<ChatLine> {
    if m.command != "PRIVMSG" || m.params.len() != 2 {
        return None;
    }
    let channel = m.params[0].strip_prefix('#')?.to_owned();
    let message_id = m.tag("id").filter(|v| !v.is_empty())?.to_owned();
    let user_id = m.tag("user-id").filter(|v| !v.is_empty())?.to_owned();
    let login = m.nick()?.to_ascii_lowercase();
    let display_name = m
        .tag("display-name")
        .filter(|v| !v.is_empty())
        .unwrap_or(&login)
        .to_owned();
    Some(ChatLine {
        message_id,
        channel,
        user_id,
        login,
        display_name,
        text: m.params[1].clone(),
        sent_at: m.tag("tmi-sent-ts").and_then(|t| t.parse().ok()),
    })
}

/// Twitch login rules: 1–25 of `a-z`, `0-9`, `_`.
pub fn valid_login(login: &str) -> bool {
    (1..=25).contains(&login.len())
        && login
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
}

fn valid_msg_id(id: &str) -> bool {
    (1..=64).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

/// One outgoing `PRIVMSG` line, CR LF included, or `None` when nothing safe
/// is left to send. Control characters become spaces (no IRC injection), a
/// leading `/` or `.` is removed (no chat commands), and the text is cut to
/// [`MAX_CHAT_CHARS`]. An invalid `reply_to` is dropped, not trusted.
pub(crate) fn privmsg(channel: &str, text: &str, reply_to: Option<&str>) -> Option<String> {
    if !valid_login(channel) {
        return None;
    }
    let clean: String = text
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    let clean = clean.trim().trim_start_matches(['/', '.']).trim_start();
    let clean: String = clean.chars().take(MAX_CHAT_CHARS).collect();
    if clean.trim().is_empty() {
        return None;
    }
    let tag = match reply_to.filter(|id| valid_msg_id(id)) {
        Some(id) => format!("@reply-parent-msg-id={id} "),
        None => String::new(),
    };
    Some(format!("{tag}PRIVMSG #{channel} :{clean}\r\n"))
}

#[cfg(test)]
mod tests {
    use super::*;

    const LINE: &str = "@badge-info=;display-name=Pilot\\sOne;id=b34ccfc7-4977-403a-8a94-33c6bac34fb8;\
        tmi-sent-ts=1765700000000;user-id=1234;emotes= :pilot!pilot@pilot.tmi.twitch.tv PRIVMSG #streamer :!canjear 5";

    #[test]
    fn parses_a_privmsg_into_a_chat_line() {
        let m = IrcMessage::parse(LINE).unwrap();
        assert_eq!(m.command, "PRIVMSG");
        assert_eq!(m.tag("emotes"), Some(""));
        assert_eq!(
            chat_line(&m).unwrap(),
            ChatLine {
                message_id: "b34ccfc7-4977-403a-8a94-33c6bac34fb8".into(),
                channel: "streamer".into(),
                user_id: "1234".into(),
                login: "pilot".into(),
                display_name: "Pilot One".into(),
                text: "!canjear 5".into(),
                sent_at: Some(1_765_700_000_000),
            }
        );
    }

    #[test]
    fn unescapes_tags_and_keeps_colons_in_text() {
        // `;` always separates tags; `\:` is the escaped semicolon.
        let m = IrcMessage::parse("@a=x\\:y\\\\z\\sq;b=c\\ :n!n@h PRIVMSG #c :a :b").unwrap();
        assert_eq!(m.tag("a"), Some("x;y\\z q"));
        assert_eq!(m.tag("b"), Some("c"));
        assert_eq!(m.params, ["#c", "a :b"]);
        let m = IrcMessage::parse("@k=end\\ PING :tmi.twitch.tv").unwrap();
        assert_eq!(m.tag("k"), Some("end"));
        assert_eq!(m.params, ["tmi.twitch.tv"]);
    }

    #[test]
    fn server_lines() {
        let ping = IrcMessage::parse("PING :tmi.twitch.tv\r\n").unwrap();
        assert_eq!(
            (ping.command.as_str(), ping.params[0].as_str()),
            ("PING", "tmi.twitch.tv")
        );
        let notice =
            IrcMessage::parse(":tmi.twitch.tv NOTICE * :Login authentication failed").unwrap();
        assert_eq!(notice.params, ["*", "Login authentication failed"]);
        let welcome = IrcMessage::parse(":tmi.twitch.tv 001 bot :Welcome, GLHF!").unwrap();
        assert_eq!(welcome.command, "001");
        assert!(IrcMessage::parse("").is_none());
        assert!(IrcMessage::parse("@only-tags").is_none());
    }

    #[test]
    fn a_privmsg_without_id_or_user_is_not_a_chat_line() {
        for line in [
            ":pilot!pilot@h PRIVMSG #streamer :hi",
            "@id=1 :pilot!pilot@h PRIVMSG #streamer :hi",
            "@user-id=1 :pilot!pilot@h PRIVMSG #streamer :hi",
            "@id=1;user-id=1 :pilot!pilot@h PRIVMSG streamer :hi",
            "@id=1;user-id=1 PRIVMSG #streamer :hi",
        ] {
            assert!(
                chat_line(&IrcMessage::parse(line).unwrap()).is_none(),
                "{line}"
            );
        }
    }

    #[test]
    fn outgoing_lines_are_single_safe_privmsgs() {
        assert_eq!(
            privmsg("streamer", "@pilot tienes 5 Tickets", Some("abc-123")).unwrap(),
            "@reply-parent-msg-id=abc-123 PRIVMSG #streamer :@pilot tienes 5 Tickets\r\n"
        );
        let injected = privmsg("streamer", "hi\r\nPRIVMSG #other :spam", None).unwrap();
        assert_eq!(injected.matches("\r\n").count(), 1);
        assert!(injected.starts_with("PRIVMSG #streamer :hi  PRIVMSG"));
        assert_eq!(
            privmsg("streamer", " /ban pilot", None).unwrap(),
            "PRIVMSG #streamer :ban pilot\r\n"
        );
        assert_eq!(
            privmsg("streamer", ".timeout x", Some("bad id;x=1")).unwrap(),
            "PRIVMSG #streamer :timeout x\r\n"
        );
        let long = privmsg("streamer", &"é".repeat(600), None).unwrap();
        assert_eq!(long.chars().filter(|c| *c == 'é').count(), MAX_CHAT_CHARS);
        assert!(privmsg("streamer", " \r\n ", None).is_none());
        assert!(privmsg("Streamer", "hi", None).is_none());
        assert!(privmsg("#streamer", "hi", None).is_none());
    }
}
