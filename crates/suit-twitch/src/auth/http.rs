use std::time::Duration;

use reqwest::{Client, RequestBuilder, StatusCode, header, redirect};
use serde::Deserialize;
use zeroize::Zeroizing;

use super::{Error, Identity, Result, Role, Tokens, valid_id, valid_login};

pub(super) struct OAuth {
    client: Client,
    client_id: String,
    #[cfg(test)]
    pub(super) base: String,
}

#[derive(Deserialize)]
pub(super) struct Grant {
    pub device_code: Zeroizing<String>,
    pub user_code: String,
    pub interval: u64,
    pub expires_in: u64,
}

#[derive(Deserialize)]
struct TokenReply {
    #[serde(flatten)]
    tokens: Tokens,
    token_type: String,
    expires_in: u64,
}

#[derive(Deserialize)]
struct Validation {
    client_id: String,
    login: String,
    user_id: String,
    scopes: Vec<String>,
    expires_in: u32,
}

#[derive(Deserialize)]
struct Failure {
    #[serde(alias = "error")]
    message: String,
}

pub(super) enum Exchange {
    Pending,
    SlowDown,
    Authorized(Tokens),
}

struct Reply(StatusCode, Zeroizing<Vec<u8>>);

impl Reply {
    fn parse<T: serde::de::DeserializeOwned>(&self) -> Result<T> {
        serde_json::from_slice(&self.1).map_err(|_| Error::InvalidResponse)
    }

    fn tokens(&self) -> Result<Tokens> {
        let reply: TokenReply = self.parse()?;
        if !reply.token_type.eq_ignore_ascii_case("bearer")
            || reply.expires_in == 0
            || !reply.tokens.valid()
        {
            return Err(Error::InvalidResponse);
        }
        Ok(reply.tokens)
    }
}

pub(super) fn secret_valid(value: &str) -> bool {
    (1..=4096).contains(&value.len()) && value.bytes().all(|b| b.is_ascii_graphic())
}

async fn send(request: RequestBuilder) -> Result<Reply> {
    let mut res = request.send().await.map_err(|_| Error::Network)?;
    let status = res.status();
    if status.is_server_error() || status.is_redirection() {
        return Err(Error::Network);
    }
    let mut body = Zeroizing::new(Vec::new());
    while let Some(chunk) = res.chunk().await.map_err(|_| Error::Network)? {
        if chunk.len() > 65_536 - body.len() {
            return Err(Error::InvalidResponse);
        }
        body.extend_from_slice(&chunk);
    }
    Ok(Reply(status, body))
}

impl OAuth {
    pub fn new(client_id: String) -> Result<Self> {
        let client = Client::builder()
            .redirect(redirect::Policy::none())
            .timeout(Duration::from_secs(10))
            .https_only(!cfg!(test))
            .build()
            .map_err(|_| Error::Network)?;
        Ok(Self {
            client,
            client_id,
            #[cfg(test)]
            base: "https://id.twitch.tv/oauth2".into(),
        })
    }

    fn url(&self, path: &str) -> String {
        #[cfg(test)]
        let base = &self.base;
        #[cfg(not(test))]
        let base = "https://id.twitch.tv/oauth2";
        format!("{base}/{path}")
    }

    async fn post(&self, path: &str, fields: &[(&str, &str)]) -> Result<Reply> {
        let mut form = vec![("client_id", self.client_id.as_str())];
        form.extend_from_slice(fields);
        send(self.client.post(self.url(path)).form(&form)).await
    }

    pub async fn start(&self, role: Role) -> Result<Grant> {
        let res = self
            .post("device", &[("scopes", &role.scopes().join(" "))])
            .await?;
        if res.0 != StatusCode::OK {
            return Err(Error::Denied);
        }
        let grant: Grant = res.parse()?;
        if !secret_valid(&grant.device_code)
            || !(4..=32).contains(&grant.user_code.len())
            || !grant
                .user_code
                .bytes()
                .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'-')
            || !(1..=60).contains(&grant.interval)
            || !(1..=3600).contains(&grant.expires_in)
        {
            return Err(Error::InvalidResponse);
        }
        Ok(grant)
    }

    pub async fn exchange(&self, role: Role, code: &str) -> Result<Exchange> {
        let res = self
            .post(
                "token",
                &[
                    ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
                    ("device_code", code),
                    ("scopes", &role.scopes().join(" ")),
                ],
            )
            .await?;
        match res.0 {
            StatusCode::OK => Ok(Exchange::Authorized(res.tokens()?)),
            StatusCode::TOO_MANY_REQUESTS => Ok(Exchange::SlowDown),
            StatusCode::BAD_REQUEST => match res.parse::<Failure>()?.message.as_str() {
                "authorization_pending" => Ok(Exchange::Pending),
                "slow_down" => Ok(Exchange::SlowDown),
                "expired_token" | "invalid device code" => Err(Error::Expired),
                _ => Err(Error::Denied),
            },
            _ => Err(Error::Denied),
        }
    }

    pub async fn validate(&self, role: Role, token: &str) -> Result<(Identity, Duration)> {
        let mut value = header::HeaderValue::from_str(&format!("OAuth {token}"))
            .map_err(|_| Error::InvalidResponse)?;
        value.set_sensitive(true);
        let res = send(
            self.client
                .get(self.url("validate"))
                .header(header::AUTHORIZATION, value),
        )
        .await?;
        match res.0 {
            StatusCode::UNAUTHORIZED => return Err(Error::Unauthorized),
            StatusCode::OK => (),
            _ => return Err(Error::Network),
        }
        let v: Validation = res.parse()?;
        if v.client_id != self.client_id
            || !valid_id(&v.user_id)
            || !valid_login(&v.login)
            || !role
                .scopes()
                .iter()
                .all(|s| v.scopes.iter().any(|granted| granted == s))
        {
            return Err(Error::Denied);
        }
        if v.expires_in == 0 {
            return Err(Error::Unauthorized);
        }
        Ok((
            Identity {
                user_id: v.user_id,
                login: v.login,
            },
            Duration::from_secs(v.expires_in.into()),
        ))
    }

    pub async fn refresh(&self, refresh_token: &str) -> Result<Tokens> {
        let res = self
            .post(
                "token",
                &[
                    ("grant_type", "refresh_token"),
                    ("refresh_token", refresh_token),
                ],
            )
            .await?;
        match res.0 {
            StatusCode::OK => res.tokens(),
            StatusCode::BAD_REQUEST | StatusCode::UNAUTHORIZED => Err(Error::Unauthorized),
            _ => Err(Error::Network),
        }
    }

    pub async fn revoke(&self, access: &str) -> Result<()> {
        let res = self.post("revoke", &[("token", access)]).await?;
        if res.0 == StatusCode::OK {
            Ok(())
        } else {
            Err(Error::RevokeFailed)
        }
    }
}
