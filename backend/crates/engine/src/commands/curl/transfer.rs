use thiserror::Error;

use super::options::Options;
use crate::commands::{CommandContext, CommandResult};
use crate::services::ConnectError;
use crate::services::http::{Url, response_head, url_scheme};
use crate::world::{Headers, HttpRequest, HttpResponse};

const MAX_REDIRECTS: u32 = 50;
const USER_AGENT: &str = "curl/7.88.1";

/// Échange avec un serveur, redirections comprises.
pub(super) struct Transfer<'a> {
    options: &'a Options,
    method: String,
    body: String,
    output: String,
}

#[derive(Debug, Error)]
enum TransferError {
    #[error("HTTPS non simulé dans cette mission")]
    Https,
    #[error("(1) Protocol \"{0}\" not supported or disabled in libcurl")]
    UnsupportedProtocol(String),
    #[error("(3) URL rejected: Bad hostname")]
    BadUrl,
    #[error("(6) Could not resolve host: {0}")]
    Unresolved(String),
    #[error("(7) Failed to connect to {host} port {port} after 0 ms: Couldn't connect to server")]
    Unreachable { host: String, port: u16 },
    #[error("(47) Maximum ({max}) redirects followed", max = MAX_REDIRECTS)]
    TooManyRedirects,
}

impl<'a> Transfer<'a> {
    pub(super) fn new(options: &'a Options) -> Self {
        let default_method = if options.is_head_only {
            "HEAD"
        } else if options.data.is_empty() {
            "GET"
        } else {
            "POST"
        };
        let method = options.method.as_deref().unwrap_or(default_method);
        Self {
            options,
            method: method.to_owned(),
            body: options.data.join("&"),
            output: String::new(),
        }
    }

    pub(super) fn run(mut self, context: &mut CommandContext<'_>) -> CommandResult {
        let Err(error) = self.follow(context) else {
            return CommandResult::success(self.output);
        };
        let is_hidden = self.options.is_silent && !self.options.shows_errors;
        let message = if is_hidden {
            String::new()
        } else {
            format!("curl: {error}")
        };
        let output = if error.keeps_output() {
            self.output
        } else {
            String::new()
        };
        CommandResult::new(output, message, error.exit_code())
    }

    /// Demande l'adresse, puis celles vers lesquelles le serveur renvoie si `-L` le demande.
    fn follow(&mut self, context: &mut CommandContext<'_>) -> Result<(), TransferError> {
        let mut address = self.options.url.clone();
        for _ in 0..=MAX_REDIRECTS {
            let url = parse_url(&address)?;
            let response = self.exchange(&url, context)?;
            let redirection = self.redirection(&response);
            self.show(&response, redirection.is_some());
            let Some(location) = redirection else {
                return Ok(());
            };
            address = url.resolve(location);
            self.adapt_to_redirection(response.status());
        }
        Err(TransferError::TooManyRedirects)
    }

    fn exchange(
        &self,
        url: &Url,
        context: &mut CommandContext<'_>,
    ) -> Result<HttpResponse, TransferError> {
        let unreachable = || TransferError::Unreachable {
            host: url.host().to_owned(),
            port: url.port(),
        };
        let connection = context
            .connect(url.host(), url.port())
            .map_err(|error| match error {
                ConnectError::Unresolved => TransferError::Unresolved(url.host().to_owned()),
                ConnectError::Unreachable | ConnectError::Refused => unreachable(),
            })?;
        let request = HttpRequest::new(&self.method, url.path())
            .with_query(url.query().clone())
            .with_headers(self.headers(url))
            .with_body(&self.body);
        // Un service qui ne parle pas HTTP est vu comme un port fermé.
        context
            .send_http(&connection, &request)
            .ok_or_else(unreachable)
    }

    fn headers(&self, url: &Url) -> Headers {
        let mut headers = Headers::default();
        headers.set("Host", url.authority());
        headers.set("User-Agent", USER_AGENT);
        headers.set("Accept", "*/*");
        if !self.body.is_empty() {
            headers.set("Content-Length", self.body.len().to_string());
            headers.set("Content-Type", "application/x-www-form-urlencoded");
        }
        for (name, value) in &self.options.headers {
            headers.set(name, value);
        }
        headers
    }

    /// Adresse à suivre, si la réponse est une redirection et que `-L` est donné.
    fn redirection<'r>(&self, response: &'r HttpResponse) -> Option<&'r str> {
        let is_redirection = matches!(response.status(), 301 | 302 | 303 | 307 | 308);
        let is_followed = self.options.follows_redirects && is_redirection;
        is_followed
            .then(|| response.headers().get("Location"))
            .flatten()
    }

    /// Ajoute à la sortie ce qui est demandé d'une réponse ; le corps d'une redirection suivie est ignoré.
    fn show(&mut self, response: &HttpResponse, is_followed: bool) {
        if self.options.is_head_only || self.options.includes_head {
            self.output.push_str(&response_head(response));
        }
        if !self.options.is_head_only && !is_followed {
            self.output.push_str(response.body());
        }
    }

    /// Après certaines redirections, la page suivante est demandée par `GET`, sans corps.
    fn adapt_to_redirection(&mut self, status: u16) {
        let becomes_get = match status {
            301 | 302 => self.method == "POST",
            303 => self.method != "HEAD",
            _ => false,
        };
        if becomes_get {
            self.method = "GET".to_owned();
            self.body.clear();
        }
    }
}

impl TransferError {
    fn exit_code(&self) -> u8 {
        match self {
            Self::Https | Self::UnsupportedProtocol(_) => 1,
            Self::BadUrl => 3,
            Self::Unresolved(_) => 6,
            Self::Unreachable { .. } => 7,
            Self::TooManyRedirects => 47,
        }
    }

    /// Les réponses déjà reçues restent affichées.
    fn keeps_output(&self) -> bool {
        matches!(self, Self::Https | Self::TooManyRedirects)
    }
}

fn parse_url(address: &str) -> Result<Url, TransferError> {
    match url_scheme(address) {
        Some(scheme) if scheme == "https" => Err(TransferError::Https),
        Some(scheme) if scheme != "http" => Err(TransferError::UnsupportedProtocol(scheme)),
        _ => Url::parse(address).ok_or(TransferError::BadUrl),
    }
}
