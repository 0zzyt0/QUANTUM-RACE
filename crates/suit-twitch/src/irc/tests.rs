//! The chat connection against a local IRC server and fake bot credentials.

use super::client::{BotCredentials, Endpoint};
use super::*;
use std::collections::VecDeque;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use suit_core::{Error, ErrorCode, Result};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader, Lines};
use tokio::net::TcpListener;
use tokio::net::tcp::{OwnedReadHalf, OwnedWriteHalf};
use tokio::sync::mpsc;
use tokio::time::timeout;

const WAIT: Duration = Duration::from_secs(5);

/// Hands out the queued tokens in order (`None` = no token), then "good".
#[derive(Clone, Default)]
struct Fake {
    tokens: Arc<Mutex<VecDeque<Option<&'static str>>>>,
    rejected: Arc<Mutex<Vec<String>>>,
}

impl Fake {
    fn with(tokens: &[Option<&'static str>]) -> Self {
        let f = Self::default();
        f.tokens.lock().unwrap().extend(tokens.iter().copied());
        f
    }
}

impl BotCredentials for Fake {
    type Token = String;

    async fn token(&self) -> Result<String> {
        match self.tokens.lock().unwrap().pop_front() {
            Some(None) => Err(Error::new(ErrorCode::InvalidStateTransition, "no bot")),
            Some(Some(t)) => Ok(t.to_owned()),
            None => Ok("good".to_owned()),
        }
    }

    fn login(_: &String) -> &str {
        "Bot"
    }

    fn bearer(token: &String) -> &str {
        token
    }

    async fn reject(&self, token: String) {
        self.rejected.lock().unwrap().push(token);
    }
}

struct Conn {
    lines: Lines<BufReader<OwnedReadHalf>>,
    write: OwnedWriteHalf,
}

impl Conn {
    async fn accept(listener: &TcpListener) -> Self {
        let (stream, _) = timeout(WAIT, listener.accept()).await.unwrap().unwrap();
        let (read, write) = stream.into_split();
        Self {
            lines: BufReader::new(read).lines(),
            write,
        }
    }

    async fn expect(&mut self, line: &str) {
        let got = timeout(WAIT, self.lines.next_line())
            .await
            .unwrap()
            .unwrap()
            .unwrap();
        assert_eq!(got, line);
    }

    async fn send(&mut self, line: &str) {
        self.write
            .write_all(format!("{line}\r\n").as_bytes())
            .await
            .unwrap();
    }

    /// Reads the login with `token` and answers with the welcome.
    async fn login(&mut self, token: &str) {
        self.expect("CAP REQ :twitch.tv/tags twitch.tv/commands")
            .await;
        self.expect(&format!("PASS oauth:{token}")).await;
        self.expect("NICK bot").await;
        self.send(":tmi.twitch.tv 001 bot :Welcome, GLHF!").await;
        self.expect("JOIN #streamer").await;
    }
}

async fn start(creds: Fake) -> (IrcClient, mpsc::Receiver<IrcEvent>, TcpListener) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let (client, events) = IrcClient::spawn_at(creds, "streamer", Endpoint::Plain(addr)).unwrap();
    (client, events, listener)
}

async fn next(events: &mut mpsc::Receiver<IrcEvent>) -> IrcEvent {
    timeout(WAIT, events.recv()).await.unwrap().unwrap()
}

const CHAT: &str = "@display-name=Pilot;id=msg-1;tmi-sent-ts=1765700000000;user-id=1234 \
    :pilot!pilot@pilot.tmi.twitch.tv PRIVMSG #streamer :!canjear 5";

#[tokio::test]
async fn logs_in_joins_relays_chat_and_sends_replies() {
    let (client, mut events, listener) = start(Fake::default()).await;
    let mut c = Conn::accept(&listener).await;
    c.login("good").await;
    assert_eq!(
        next(&mut events).await,
        IrcEvent::Connected {
            login: "bot".into()
        }
    );

    c.send(":other!other@h PRIVMSG #otherchannel :!canjear 5")
        .await;
    c.send(CHAT).await;
    let IrcEvent::Chat(line) = next(&mut events).await else {
        panic!("expected chat");
    };
    assert_eq!(
        (
            line.message_id.as_str(),
            line.user_id.as_str(),
            line.text.as_str()
        ),
        ("msg-1", "1234", "!canjear 5")
    );

    c.send("@msg-id=msg_ratelimit :tmi.twitch.tv NOTICE #streamer :slow down")
        .await;
    assert_eq!(
        next(&mut events).await,
        IrcEvent::Notice {
            msg_id: "msg_ratelimit".into()
        }
    );

    client
        .say("@pilot hola\r\nQUIT", Some("msg-1"))
        .await
        .unwrap();
    c.expect("@reply-parent-msg-id=msg-1 PRIVMSG #streamer :@pilot hola  QUIT")
        .await;
    let err = client.say(" \n ", None).await.unwrap_err();
    assert_eq!(err.code, ErrorCode::InvalidArgument);

    c.send("PING :tmi.twitch.tv").await;
    c.expect("PONG :tmi.twitch.tv").await;

    client.shutdown().await;
    c.expect("PART #streamer").await;
    let rest = timeout(WAIT, c.lines.next_line()).await.unwrap().unwrap();
    assert_eq!(rest, None, "the connection is closed after shutdown");
}

#[tokio::test]
async fn a_refused_login_reports_the_exact_token_and_waits() {
    let creds = Fake::with(&[Some("stale")]);
    let (client, mut events, listener) = start(creds.clone()).await;
    let mut c = Conn::accept(&listener).await;
    c.expect("CAP REQ :twitch.tv/tags twitch.tv/commands").await;
    c.expect("PASS oauth:stale").await;
    c.expect("NICK bot").await;
    c.send(":tmi.twitch.tv NOTICE * :Login authentication failed")
        .await;
    let IrcEvent::Disconnected { reason, retry_in } = next(&mut events).await else {
        panic!("expected disconnect");
    };
    assert_eq!(reason, DisconnectReason::AuthRejected);
    assert!(retry_in >= Duration::from_secs(30));
    assert_eq!(*creds.rejected.lock().unwrap(), ["stale"]);
    // Sends are refused while waiting, and shutdown does not wait for the retry.
    assert!(client.say("hola", None).await.is_err());
    timeout(WAIT, client.shutdown()).await.unwrap();
}

#[tokio::test]
async fn reconnects_when_twitch_asks_and_after_a_drop() {
    let (client, mut events, listener) = start(Fake::default()).await;
    let mut c = Conn::accept(&listener).await;
    c.login("good").await;
    assert!(matches!(
        next(&mut events).await,
        IrcEvent::Connected { .. }
    ));
    c.send(":tmi.twitch.tv RECONNECT").await;
    assert_eq!(
        next(&mut events).await,
        IrcEvent::Disconnected {
            reason: DisconnectReason::Reconnect,
            retry_in: Duration::from_secs(1)
        }
    );

    let mut c = Conn::accept(&listener).await;
    c.login("good").await;
    assert!(matches!(
        next(&mut events).await,
        IrcEvent::Connected { .. }
    ));
    drop(c);
    assert_eq!(
        next(&mut events).await,
        IrcEvent::Disconnected {
            reason: DisconnectReason::Network,
            retry_in: Duration::from_secs(1)
        }
    );
    client.shutdown().await;
}

#[tokio::test]
async fn no_bot_token_means_no_connection() {
    let (client, mut events, listener) = start(Fake::with(&[None])).await;
    assert_eq!(
        next(&mut events).await,
        IrcEvent::Disconnected {
            reason: DisconnectReason::NoToken,
            retry_in: Duration::from_secs(1)
        }
    );
    let err = client.say("hola", None).await.unwrap_err();
    assert_eq!(err.code, ErrorCode::InvalidStateTransition);
    // The retry asks for a token again and connects.
    let mut c = Conn::accept(&listener).await;
    c.login("good").await;
    assert!(matches!(
        next(&mut events).await,
        IrcEvent::Connected { .. }
    ));
    client.shutdown().await;
}

#[tokio::test]
async fn an_oversized_line_drops_the_connection() {
    let (client, mut events, listener) = start(Fake::default()).await;
    let mut c = Conn::accept(&listener).await;
    c.login("good").await;
    assert!(matches!(
        next(&mut events).await,
        IrcEvent::Connected { .. }
    ));
    c.write.write_all(&[b'x'; 9000]).await.unwrap();
    assert!(matches!(
        next(&mut events).await,
        IrcEvent::Disconnected {
            reason: DisconnectReason::Network,
            ..
        }
    ));
    client.shutdown().await;
}

#[tokio::test]
async fn only_valid_channels() {
    for channel in ["", "Streamer", "#streamer", "a b", &"x".repeat(26)] {
        let addr = "127.0.0.1:9".parse().unwrap();
        assert!(IrcClient::spawn_at(Fake::default(), channel, Endpoint::Plain(addr)).is_err());
    }
}

// Review of #91 (ChatGPT): lines survive cancellation, refusals after the
// welcome report the token, and dropped handles stop the retries.

mod read_line {
    use super::super::client::read_line;
    use super::super::message::MAX_LINE;
    use std::io::ErrorKind;
    use tokio::io::{AsyncWriteExt, BufReader, duplex};

    #[tokio::test]
    async fn a_line_cut_by_a_cancelled_read_is_kept_whole() {
        let (mut tx, rx) = duplex(64);
        let mut reader = BufReader::new(rx);
        let mut buf = Vec::new();
        tx.write_all(b"PING :tw").await.unwrap();
        // The read is polled once (it takes "PING :tw"), then a ready branch wins.
        tokio::select! {
            biased;
            _ = read_line(&mut reader, &mut buf) => panic!("no full line yet"),
            _ = std::future::ready(()) => {}
        }
        tx.write_all(b"itch\r\n").await.unwrap();
        let line = read_line(&mut reader, &mut buf).await.unwrap();
        assert_eq!(line.as_deref(), Some("PING :twitch\r\n"));
        assert!(buf.is_empty());
    }

    #[tokio::test]
    async fn the_size_limit_counts_bytes_from_cancelled_reads() {
        let (mut tx, rx) = duplex(MAX_LINE * 2);
        let mut reader = BufReader::new(rx);
        let mut buf = Vec::new();
        tx.write_all(&vec![b'x'; MAX_LINE - 10]).await.unwrap();
        tokio::select! {
            biased;
            _ = read_line(&mut reader, &mut buf) => panic!("no full line yet"),
            _ = std::future::ready(()) => {}
        }
        tx.write_all(&[b'x'; 20]).await.unwrap();
        tx.write_all(b"\r\n").await.unwrap();
        let err = read_line(&mut reader, &mut buf).await.unwrap_err();
        assert_eq!(err.kind(), ErrorKind::InvalidData);
    }

    #[tokio::test]
    async fn end_of_stream_inside_a_line_is_an_error_and_clean_end_is_none() {
        let (mut tx, rx) = duplex(64);
        let mut reader = BufReader::new(rx);
        let mut buf = Vec::new();
        tx.write_all(b"PING :a\r\nPRIVMSG #c :cut").await.unwrap();
        drop(tx);
        assert_eq!(
            read_line(&mut reader, &mut buf).await.unwrap().as_deref(),
            Some("PING :a\r\n")
        );
        let err = read_line(&mut reader, &mut buf).await.unwrap_err();
        assert_eq!(err.kind(), ErrorKind::UnexpectedEof);

        let (tx, rx) = duplex(64);
        drop(tx);
        let mut reader = BufReader::new(rx);
        assert!(
            read_line(&mut reader, &mut Vec::new())
                .await
                .unwrap()
                .is_none()
        );
    }
}

#[tokio::test]
async fn a_refusal_after_the_welcome_reports_the_login_token() {
    let creds = Fake::with(&[Some("first")]);
    let (client, mut events, listener) = start(creds.clone()).await;
    let mut c = Conn::accept(&listener).await;
    c.login("first").await;
    assert!(matches!(
        next(&mut events).await,
        IrcEvent::Connected { .. }
    ));
    c.send(":tmi.twitch.tv NOTICE * :Login authentication failed")
        .await;
    assert!(matches!(
        next(&mut events).await,
        IrcEvent::Disconnected {
            reason: DisconnectReason::AuthRejected,
            ..
        }
    ));
    assert_eq!(*creds.rejected.lock().unwrap(), ["first"]);
    client.shutdown().await;
}

#[tokio::test]
async fn dropping_every_handle_stops_the_retries() {
    let (client, mut events, _listener) = start(Fake::with(&[None])).await;
    assert!(matches!(
        next(&mut events).await,
        IrcEvent::Disconnected {
            reason: DisconnectReason::NoToken,
            ..
        }
    ));
    drop(client);
    // The task ends, so the event channel closes instead of reconnecting.
    assert_eq!(timeout(WAIT, events.recv()).await.unwrap(), None);
}
