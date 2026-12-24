use std::borrow::Cow;

use thiserror::Error;

use super::options::Options;
use crate::commands::{CommandContext, CommandResult};
use crate::limits::cost;
use crate::services::ConnectError;
use crate::services::http::{BadUrl, Url, response_head, url_scheme};
use crate::world::{Headers, HttpRequest, HttpResponse};

const MAX_REDIRECTS: u32 = 50;
/// Travail de recopier un paramètre de l'adresse dans la requête, en plus de l'avoir lu.
const PARAMETER_COST: u64 = 6;
const USER_AGENT: &str = "curl/7.88.1";

/// Échange avec un serveur, redirections comprises.
pub(super) struct Transfer<'a> {
    options: &'a Options,
    method: &'a str,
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
            method,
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
        let mut address = Cow::Borrowed(&*self.options.url);
        for _ in 0..=MAX_REDIRECTS {
            let mut work = 0;
            let url = parse_url(&address, &mut work);
            context.note_uncounted(work);
            let url = url?;
            let response = self.exchange(&url, context)?;
            let redirection = self.redirection(&response);
            self.show(&response, redirection.is_some());
            let Some(location) = redirection else {
                return Ok(());
            };
            address = Cow::Owned(url.resolve(location));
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
        context.note_uncounted(2 * cost::scanned(url.host().len()));
        let connection = context
            .connect(url.host(), url.port())
            .map_err(|error| match error {
                ConnectError::Unresolved => TransferError::Unresolved(url.host().to_owned()),
                ConnectError::Unreachable | ConnectError::Refused => unreachable(),
            })?;
        // La requête est recopiée, puis comparée à la précédente ; la réponse cite parfois le chemin.
        let copied = 3 * cost::copied(self.method.len()) + 5 * cost::measured(url.path().len());
        context.note_uncounted(copied + url.query().len() as u64 * PARAMETER_COST);
        let request = HttpRequest::new(self.method, url.path())
            .with_query(url.query().clone())
            .with_headers(self.headers(url))
            .with_body(&self.body);
        // Un service qui ne parle pas HTTP est vu comme un port fermé.
        context
            .send_http(&connection, &request)
            .ok_or_else(unreachable)
    }

    fn headers(&self, url: &Url) -> Headers {
        let field = |name: &str, value: &str| (name.to_owned(), value.to_owned());
        let mut fields = vec![
            field("Host", &url.authority()),
            field("User-Agent", USER_AGENT),
            field("Accept", "*/*"),
        ];
        if !self.body.is_empty() {
            fields.push(field("Content-Length", &self.body.len().to_string()));
            fields.push(field("Content-Type", "application/x-www-form-urlencoded"));
        }
        fields.extend_from_slice(&self.options.headers);
        Headers::of(fields)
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
            self.method = "GET";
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

/// Ajoute à `work` le travail de lire l'adresse, en caractères.
fn parse_url(address: &str, work: &mut u64) -> Result<Url, TransferError> {
    let url = match url_scheme(address, work) {
        Some(scheme) if scheme == "https" => return Err(TransferError::Https),
        Some(scheme) if scheme != "http" => {
            return Err(TransferError::UnsupportedProtocol(scheme));
        }
        Some(_) => Url::parse(address, work),
        // Le protocole n'est cherché qu'une fois.
        None => Url::parse_rest(address, work),
    };
    url.map_err(|BadUrl| TransferError::BadUrl)
}
