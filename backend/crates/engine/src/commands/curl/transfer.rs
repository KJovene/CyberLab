use std::borrow::Cow;

use thiserror::Error;

use super::options::Options;
use crate::commands::{CommandContext, CommandResult};
use crate::limits::cost;
use crate::services::ConnectError;
use crate::services::http::{BadUrl, Url, response_head, url_scheme};
use crate::vfs::path_names;
use crate::world::{Headers, HttpRequest, HttpResponse};

const MAX_REDIRECTS: u32 = 50;
/// Travail de décoder un champ d'un formulaire ou des paramètres d'une adresse, puis de le ranger.
const FIELD_COST: u64 = 11;
const UNNAMED_COST: u64 = 7;
const SEPARATOR_COST: u64 = 1;
const DECODED_COST: u64 = 2;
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
            context.note_uncounted(cost::scanned(address.len()));
            let url = parse_url(&address, context)?;
            context.note_uncounted(cost_of_form(query_of(&address, &url)));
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
        let host = url.host().len();
        context.note_uncounted(cost::searched(host + host / 2));
        let connection = context
            .connect(url.host(), url.port())
            .map_err(|error| match error {
                ConnectError::Unresolved => TransferError::Unresolved(url.host().to_owned()),
                ConnectError::Unreachable | ConnectError::Refused => unreachable(),
            })?;
        // Chaque en-tête posé est cherché parmi les précédents ; le serveur suit le chemin et lit le formulaire, puis la
        // requête est comparée à la précédente.
        let headers = self.options.headers.len() as u64;
        let sent = headers * headers / 8 + 9 * cost::copied(self.method.len());
        let followed = cost::path(followed_path(url.path()));
        let path = followed * 7 / 4 + 5 * cost::measured(url.path().len());
        context.note_uncounted(sent + path + cost_of_form(&self.body));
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

/// Partie d'un chemin que le serveur suit : il refuse de remonter (`..`).
fn followed_path(path: &str) -> &str {
    if path_names(path).all(|name| name != "..") {
        return path;
    }
    let is_climb = |start: &usize| matches!(path.as_bytes().get(start + 3), None | Some(b'/'));
    let mut climbs = path.match_indices("/..").map(|(start, _)| start);
    climbs.find(is_climb).map_or("", |start| &path[..start])
}

/// Paramètres écrits dans l'adresse. Le chemin, qui les précède, n'est pas relu.
fn query_of<'a>(address: &'a str, url: &Url) -> &'a str {
    let after_path = address.get(url.path().len()..).unwrap_or(address);
    after_path.split_once('?').map_or("", |(_, query)| query)
}

/// Travail de lire un formulaire, ou les paramètres d'une adresse.
fn cost_of_form(text: &str) -> u64 {
    let count = |wanted| cost::count(text, wanted);
    let decoded = if count(b'%') > 0 {
        cost_of_decoding(text)
    } else {
        0
    };
    9 * cost::scanned(text.len()) / 2 + cost_of_fields(text) + count(b'+') / 4 + decoded
}

/// Travail de garder les champs d'un formulaire. Rien n'est gardé d'un champ vide, et peu d'un champ sans nom.
fn cost_of_fields(text: &str) -> u64 {
    let (mut cost, mut is_start) = (0, true);
    for byte in text.bytes() {
        cost += match (byte, is_start) {
            (b'&', _) => SEPARATOR_COST,
            (b'=', true) => UNNAMED_COST,
            (_, true) => FIELD_COST,
            _ => 0,
        };
        is_start = byte == b'&';
    }
    cost
}

/// Travail de décoder les `%XX`, octet par octet : un champ dont la première est fausse n'est pas décodé.
fn cost_of_decoding(text: &str) -> u64 {
    let is_decoded = |field: &&str| {
        field.split_once('%').is_some_and(|(_, after)| {
            let digits = after.as_bytes().first_chunk::<2>();
            digits.is_some_and(|digits| digits.iter().all(u8::is_ascii_hexdigit))
        })
    };
    let (mut fields, mut length) = (0, 0);
    for field in text.split('&').filter(is_decoded) {
        fields += 1;
        length += field.len();
    }
    cost::read(length) / 2 + fields * DECODED_COST
}

fn parse_url(address: &str, context: &mut CommandContext<'_>) -> Result<Url, TransferError> {
    let url = match url_scheme(address) {
        Some(scheme) if scheme == "https" => return Err(TransferError::Https),
        Some(scheme) if scheme != "http" => {
            return Err(TransferError::UnsupportedProtocol(scheme));
        }
        Some(_) => Url::parse(address),
        // Le protocole n'est cherché qu'une fois.
        None => Url::parse_rest(address),
    };
    url.map_err(|BadUrl { read }| {
        // La machine et le port ont été cherchés plusieurs fois.
        context.note_uncounted(cost::scanned(read));
        TransferError::BadUrl
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn un_champ_vide_ne_coute_pas_un_champ() {
        assert_eq!(cost_of_fields(""), 0);
        assert_eq!(cost_of_fields("a"), FIELD_COST);
        assert_eq!(cost_of_fields("&&&&"), 4 * SEPARATOR_COST);
        assert_eq!(
            cost_of_fields("a=1&=2&&b"),
            2 * FIELD_COST + UNNAMED_COST + 3 * SEPARATOR_COST
        );
        // Seul un champ dont le premier `%` est juste est décodé.
        let undecoded = cost_of_decoding("a=%zz&b&%4");
        let decoded = cost_of_decoding("a=%41&b&%4");
        assert_eq!(undecoded, 0);
        assert_eq!(decoded, cost::read(5) / 2 + DECODED_COST);
    }
}
