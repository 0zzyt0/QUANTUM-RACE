//! The bot's chat connection. One task owns the socket: it logs in with a fresh
//! bot token from [`TokenSource`] on every connect, joins the streamer's
//! channel, answers keep-alives, reconnects with back-off, and reports a
//! refused login with the exact token used.

use super::message::{ChatLine, IrcMessage, MAX_LINE, chat_line, privmsg, valid_login};
use crate::auth::{SecretToken, TokenSource};
use std::future::Future;
use std::sync::Arc;
use std::time::Duration;
use suit_core::{Error, ErrorCode, Result};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::sync::{mpsc, oneshot};
use tokio::time::{Instant, sleep_until, timeout};
use zeroize::Zeroizing;

const TWITCH_HOST: &str = "irc.chat.twitch.tv";
const TWITCH_TLS_PORT: u16 = 6697;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const LOGIN_TIMEOUT: Duration = Duration::from_secs(15);
/// Twitch pings about every 5 minutes; after this much silence we ping.
const IDLE: Duration = Duration::from_secs(5 * 60 + 30);
const PONG_TIMEOUT: Duration = Duration::from_secs(15);
const FIRST_RETRY: Duration = Duration::from_secs(1);
const MAX_RETRY: Duration = Duration::from_secs(60);
/// After Twitch refuses the login, wait at least this long.
const AUTH_RETRY: Duration = Duration::from_secs(30);

/// Where to connect. Production always uses Twitch over TLS.
#[derive(Debug, Clone)]
pub(crate) enum Endpoint {
    Twitch,
    #[cfg(test)]
    Plain(std::net::SocketAddr),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DisconnectReason {
    /// The bot account has no usable token (not paired, or being revalidated).
    NoToken,
    /// Twitch refused the login. The token was reported with `invalidate`.
    AuthRejected,
    /// Twitch asked us to reconnect.
    Reconnect,
    /// Connection lost, refused or silent.
    Network,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum IrcEvent {
    /// Logged in as `login` and joined the channel.
    Connected {
        login: String,
    },
    Chat(ChatLine),
    /// A Twitch `NOTICE` with its `msg-id` (e.g. `msg_ratelimit`, `msg_duplicate`).
    Notice {
        msg_id: String,
    },
    Disconnected {
        reason: DisconnectReason,
        retry_in: Duration,
    },
}

enum Request {
    Say {
        text: String,
        reply_to: Option<String>,
        reply: oneshot::Sender<Result<()>>,
    },
    Shutdown(oneshot::Sender<()>),
}

/// Handle to the chat connection. Cheap to clone.
#[derive(Clone)]
pub struct IrcClient(mpsc::Sender<Request>);

fn not_connected() -> Error {
    Error::new(
        ErrorCode::InvalidStateTransition,
        "Twitch chat is not connected",
    )
}

impl IrcClient {
    /// Starts the connection task for `channel` (the streamer's login). Events
    /// arrive on the returned receiver; dropping it does not stop the task.
    pub fn spawn<T>(tokens: T, channel: &str) -> Result<(Self, mpsc::Receiver<IrcEvent>)>
    where
        T: TokenSource + 'static,
    {
        Self::spawn_at(Bot(tokens), channel, Endpoint::Twitch)
    }

    pub(crate) fn spawn_at<C: BotCredentials>(
        creds: C,
        channel: &str,
        endpoint: Endpoint,
    ) -> Result<(Self, mpsc::Receiver<IrcEvent>)> {
        if !valid_login(channel) {
            return Err(Error::new(
                ErrorCode::InvalidArgument,
                "Invalid Twitch channel",
            ));
        }
        let (tx, rx) = mpsc::channel(32);
        let (events, events_rx) = mpsc::channel(256);
        let task = Task {
            creds,
            channel: channel.to_owned(),
            endpoint,
            requests: rx,
            events,
        };
        tokio::spawn(task.run());
        Ok((Self(tx), events_rx))
    }

    /// Sends one chat message, threaded under `reply_to` when given. `Ok`
    /// means it was written to the socket; Twitch may still drop it.
    pub async fn say(&self, text: &str, reply_to: Option<&str>) -> Result<()> {
        let (reply, rx) = oneshot::channel();
        self.0
            .send(Request::Say {
                text: text.to_owned(),
                reply_to: reply_to.map(str::to_owned),
                reply,
            })
            .await
            .map_err(|_| not_connected())?;
        rx.await.map_err(|_| not_connected())?
    }

    /// Closes the connection and stops the task.
    pub async fn shutdown(&self) {
        let (reply, rx) = oneshot::channel();
        if self.0.send(Request::Shutdown(reply)).await.is_ok() {
            let _ = rx.await;
        }
    }
}

/// What the connection needs from the bot account. Production wraps a
/// [`TokenSource`]; tests use a fake so no token constructor is exposed.
pub(crate) trait BotCredentials: Send + Sync + 'static {
    type Token: Send;
    fn token(&self) -> impl Future<Output = Result<Self::Token>> + Send;
    fn login(token: &Self::Token) -> &str;
    fn bearer(token: &Self::Token) -> &str;
    /// Twitch refused this exact token.
    fn reject(&self, token: Self::Token) -> impl Future<Output = ()> + Send;
}

struct Bot<T>(T);

impl<T: TokenSource + 'static> BotCredentials for Bot<T> {
    type Token = SecretToken;

    async fn token(&self) -> Result<SecretToken> {
        self.0.bot_token().await
    }

    fn login(token: &SecretToken) -> &str {
        &token.identity().login
    }

    fn bearer(token: &SecretToken) -> &str {
        token.bearer()
    }

    async fn reject(&self, token: SecretToken) {
        let _ = self.0.invalidate(token).await;
    }
}

trait Io: AsyncRead + AsyncWrite + Unpin + Send {}
impl<S: AsyncRead + AsyncWrite + Unpin + Send> Io for S {}

async fn connect(endpoint: &Endpoint) -> std::io::Result<Box<dyn Io>> {
    match endpoint {
        Endpoint::Twitch => {
            use rustls_platform_verifier::BuilderVerifierExt;
            use tokio_rustls::rustls::{self, pki_types::ServerName};
            let provider = Arc::new(rustls::crypto::aws_lc_rs::default_provider());
            let config = rustls::ClientConfig::builder_with_provider(provider)
                .with_safe_default_protocol_versions()
                .and_then(|b| b.with_platform_verifier())
                .map_err(std::io::Error::other)?
                .with_no_client_auth();
            let tcp = tokio::net::TcpStream::connect((TWITCH_HOST, TWITCH_TLS_PORT)).await?;
            tcp.set_nodelay(true)?;
            let name = ServerName::try_from(TWITCH_HOST).map_err(std::io::Error::other)?;
            let tls = tokio_rustls::TlsConnector::from(Arc::new(config))
                .connect(name, tcp)
                .await?;
            Ok(Box::new(tls))
        }
        #[cfg(test)]
        Endpoint::Plain(addr) => Ok(Box::new(tokio::net::TcpStream::connect(addr).await?)),
    }
}

enum End {
    Shutdown(Option<oneshot::Sender<()>>),
    Lost {
        reason: DisconnectReason,
        was_connected: bool,
    },
}

enum Stop {
    Retry,
    Now(Option<oneshot::Sender<()>>),
}

struct Task<C: BotCredentials> {
    creds: C,
    channel: String,
    endpoint: Endpoint,
    requests: mpsc::Receiver<Request>,
    events: mpsc::Sender<IrcEvent>,
}

/// Reads one line of at most [`MAX_LINE`] bytes. `Ok(None)` at a clean end
/// of stream.
///
/// Cancel-safe: it runs inside `select!` next to sends and timers. Bytes of a
/// line read before a cancellation stay in `buf` (owned by the caller across
/// calls) and the next call continues that line; `buf` is cleared only when a
/// whole line is taken. The size limit counts the bytes already buffered.
pub(crate) async fn read_line<R: AsyncRead + Unpin>(
    reader: &mut BufReader<R>,
    buf: &mut Vec<u8>,
) -> std::io::Result<Option<String>> {
    use std::io::{Error, ErrorKind};
    loop {
        if buf.last() == Some(&b'\n') {
            let line = String::from_utf8_lossy(buf).into_owned();
            buf.clear();
            return Ok(Some(line));
        }
        let remaining = MAX_LINE.saturating_sub(buf.len());
        if remaining == 0 {
            return Err(Error::new(ErrorKind::InvalidData, "IRC line too long"));
        }
        let n = (&mut *reader)
            .take(remaining as u64)
            .read_until(b'\n', buf)
            .await?;
        if n == 0 {
            return if buf.is_empty() {
                Ok(None)
            } else {
                Err(Error::new(ErrorKind::UnexpectedEof, "IRC line cut"))
            };
        }
    }
}

fn login_refused(m: &IrcMessage) -> bool {
    m.command == "NOTICE"
        && m.params.last().is_some_and(|t| {
            t.starts_with("Login authentication failed")
                || t.starts_with("Improperly formatted auth")
        })
}

impl<C: BotCredentials> Task<C> {
    fn emit(&self, event: IrcEvent) {
        // A full or closed receiver must never stall the connection.
        let _ = self.events.try_send(event);
    }

    async fn run(mut self) {
        let mut retry = FIRST_RETRY;
        loop {
            let (reason, was_connected) = match self.session().await {
                End::Shutdown(reply) => {
                    if let Some(r) = reply {
                        let _ = r.send(());
                    }
                    return;
                }
                End::Lost {
                    reason,
                    was_connected,
                } => (reason, was_connected),
            };
            if was_connected {
                retry = FIRST_RETRY;
            }
            let wait = if reason == DisconnectReason::AuthRejected {
                retry.max(AUTH_RETRY)
            } else {
                retry
            };
            self.emit(IrcEvent::Disconnected {
                reason,
                retry_in: wait,
            });
            if let Stop::Now(reply) = self.pause(wait).await {
                if let Some(reply) = reply {
                    let _ = reply.send(());
                }
                return;
            }
            retry = (retry * 2).min(MAX_RETRY);
        }
    }

    /// Waits before reconnecting, refusing sends meanwhile. Stops on a
    /// shutdown request or when every [`IrcClient`] handle is gone.
    async fn pause(&mut self, wait: Duration) -> Stop {
        let until = Instant::now() + wait;
        loop {
            tokio::select! {
                _ = sleep_until(until) => return Stop::Retry,
                req = self.requests.recv() => match req {
                    None => return Stop::Now(None),
                    Some(Request::Shutdown(reply)) => return Stop::Now(Some(reply)),
                    Some(Request::Say { reply, .. }) => {
                        let _ = reply.send(Err(not_connected()));
                    }
                },
            }
        }
    }

    async fn session(&mut self) -> End {
        let lost = |reason| End::Lost {
            reason,
            was_connected: false,
        };
        let Ok(token) = self.creds.token().await else {
            return lost(DisconnectReason::NoToken);
        };
        let login = C::login(&token).to_ascii_lowercase();
        if !valid_login(&login) {
            return lost(DisconnectReason::NoToken);
        }
        let Ok(Ok(stream)) = timeout(CONNECT_TIMEOUT, connect(&self.endpoint)).await else {
            return lost(DisconnectReason::Network);
        };
        let (read, mut write) = tokio::io::split(stream);
        let mut reader = BufReader::new(read);
        let mut buf = Vec::new();

        let hello = Zeroizing::new(format!(
            "CAP REQ :twitch.tv/tags twitch.tv/commands\r\nPASS oauth:{}\r\nNICK {login}\r\n",
            C::bearer(&token)
        ));
        if write.write_all(hello.as_bytes()).await.is_err() {
            return lost(DisconnectReason::Network);
        }
        drop(hello);
        // The token stays (zeroized on drop) until the session ends, so a
        // refusal at any point reports the exact token this login used.
        match self.await_welcome(&mut reader, &mut write, &mut buf).await {
            Ok(()) => {}
            Err(DisconnectReason::AuthRejected) => {
                self.creds.reject(token).await;
                return lost(DisconnectReason::AuthRejected);
            }
            Err(reason) => return lost(reason),
        }
        if write
            .write_all(format!("JOIN #{}\r\n", self.channel).as_bytes())
            .await
            .is_err()
        {
            return lost(DisconnectReason::Network);
        }
        self.emit(IrcEvent::Connected { login });
        let reason = self.connected(&mut reader, &mut write, &mut buf).await;
        let _ = write.shutdown().await;
        if matches!(reason, Err(DisconnectReason::AuthRejected)) {
            self.creds.reject(token).await;
        }
        match reason {
            Ok(reply) => End::Shutdown(reply),
            Err(reason) => End::Lost {
                reason,
                was_connected: true,
            },
        }
    }

    /// Waits for `001`.
    async fn await_welcome<R, W>(
        &mut self,
        reader: &mut BufReader<R>,
        write: &mut W,
        buf: &mut Vec<u8>,
    ) -> std::result::Result<(), DisconnectReason>
    where
        R: AsyncRead + Unpin,
        W: AsyncWrite + Unpin,
    {
        let deadline = Instant::now() + LOGIN_TIMEOUT;
        loop {
            let line = match timeout(deadline - Instant::now(), read_line(reader, buf)).await {
                Ok(Ok(Some(line))) => line,
                _ => return Err(DisconnectReason::Network),
            };
            let Some(m) = IrcMessage::parse(&line) else {
                continue;
            };
            if m.command == "001" {
                return Ok(());
            }
            if login_refused(&m) {
                return Err(DisconnectReason::AuthRejected);
            }
            if m.command == "PING" {
                let pong = format!("PONG :{}\r\n", m.params.last().map_or("", String::as_str));
                if write.write_all(pong.as_bytes()).await.is_err() {
                    return Err(DisconnectReason::Network);
                }
            }
        }
    }

    /// The logged-in loop. `Ok` on shutdown, `Err` when the connection is lost.
    async fn connected<R, W>(
        &mut self,
        reader: &mut BufReader<R>,
        write: &mut W,
        buf: &mut Vec<u8>,
    ) -> std::result::Result<Option<oneshot::Sender<()>>, DisconnectReason>
    where
        R: AsyncRead + Unpin,
        W: AsyncWrite + Unpin,
    {
        let mut deadline = Instant::now() + IDLE;
        let mut pinged = false;
        loop {
            tokio::select! {
                line = read_line(reader, buf) => {
                    let line = match line {
                        Ok(Some(line)) => line,
                        _ => return Err(DisconnectReason::Network),
                    };
                    deadline = Instant::now() + IDLE;
                    pinged = false;
                    let Some(m) = IrcMessage::parse(&line) else { continue };
                    match m.command.as_str() {
                        "PING" => {
                            let pong = format!("PONG :{}\r\n", m.params.last().map_or("", String::as_str));
                            if write.write_all(pong.as_bytes()).await.is_err() {
                                return Err(DisconnectReason::Network);
                            }
                        }
                        "RECONNECT" => return Err(DisconnectReason::Reconnect),
                        "PRIVMSG" => {
                            if let Some(chat) = chat_line(&m).filter(|c| c.channel == self.channel) {
                                self.emit(IrcEvent::Chat(chat));
                            }
                        }
                        "NOTICE" => {
                            if login_refused(&m) {
                                return Err(DisconnectReason::AuthRejected);
                            }
                            if let Some(id) = m.tag("msg-id") {
                                self.emit(IrcEvent::Notice { msg_id: id.to_owned() });
                            }
                        }
                        _ => {}
                    }
                }
                _ = sleep_until(deadline) => {
                    if pinged {
                        return Err(DisconnectReason::Network);
                    }
                    if write.write_all(b"PING :tmi.twitch.tv\r\n").await.is_err() {
                        return Err(DisconnectReason::Network);
                    }
                    pinged = true;
                    deadline = Instant::now() + PONG_TIMEOUT;
                }
                req = self.requests.recv() => match req {
                    None => return Ok(None),
                    Some(Request::Shutdown(reply)) => {
                        let _ = write.write_all(format!("PART #{}\r\n", self.channel).as_bytes()).await;
                        return Ok(Some(reply));
                    }
                    Some(Request::Say { text, reply_to, reply }) => {
                        let result = match privmsg(&self.channel, &text, reply_to.as_deref()) {
                            None => Err(Error::new(ErrorCode::InvalidArgument, "Nothing to send")),
                            Some(line) => match write.write_all(line.as_bytes()).await {
                                Ok(()) => Ok(()),
                                Err(_) => {
                                    let _ = reply.send(Err(not_connected()));
                                    return Err(DisconnectReason::Network);
                                }
                            },
                        };
                        let _ = reply.send(result);
                    }
                },
            }
        }
    }
}
