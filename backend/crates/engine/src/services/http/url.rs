use std::collections::BTreeMap;

use super::form::parse_form;
use crate::text::parse_digits;

const DEFAULT_PORT: u16 = 80;
const LINE_ENDS: [char; 4] = ['\n', '\r', '\u{2028}', '\u{2029}'];

/// Adresse `http` découpée.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Url {
    host: String,
    port: u16,
    path: String,
    query: BTreeMap<String, String>,
}

/// Adresse refusée.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BadUrl {
    /// Longueur lue avant le refus.
    pub read: usize,
}

impl Url {
    /// Lit `http://machine:port/chemin?paramètres#ancre`, où seule la machine est obligatoire ; refuse une adresse mal
    /// formée ou d'un autre protocole.
    pub fn parse(text: &str) -> Result<Self, BadUrl> {
        match split_scheme(text) {
            Some((scheme, rest)) if scheme.eq_ignore_ascii_case("http") => Self::parse_rest(rest),
            Some((scheme, _)) => Err(BadUrl { read: scheme.len() }),
            None => Self::parse_rest(text),
        }
    }

    /// Lit ce qui suit `http://`, ou une adresse sans protocole : la machine et le port d'abord, le reste ensuite.
    pub fn parse_rest(rest: &str) -> Result<Self, BadUrl> {
        let mut authority = rest;
        for end in ['/', '?', '#'] {
            authority = authority.split(end).next().unwrap_or(authority);
        }
        let refused = BadUrl {
            read: authority.len(),
        };
        let (host, port) = match authority.split_once(':') {
            Some((host, port)) => {
                let port = parse_digits(port).filter(|port| *port >= 1);
                (host, port.ok_or(refused)?)
            }
            None => (authority, DEFAULT_PORT),
        };
        if host.is_empty() {
            return Err(refused);
        }
        let after = &rest[authority.len()..];
        let (after, fragment) = after.split_once('#').unwrap_or((after, ""));
        if fragment.contains(LINE_ENDS) {
            return Err(BadUrl { read: rest.len() });
        }
        let (path, query) = after.split_once('?').unwrap_or((after, ""));
        let path = if path.is_empty() { "/" } else { path };
        Ok(Self {
            host: host.to_owned(),
            port,
            path: path.to_owned(),
            query: parse_form(query),
        })
    }

    pub fn host(&self) -> &str {
        &self.host
    }

    pub fn port(&self) -> u16 {
        self.port
    }

    /// Chemin demandé, sans les paramètres.
    pub fn path(&self) -> &str {
        &self.path
    }

    pub fn query(&self) -> &BTreeMap<String, String> {
        &self.query
    }

    /// Machine, et port s'il n'est pas celui du web : la valeur de l'en-tête `Host`.
    pub fn authority(&self) -> String {
        if self.port == DEFAULT_PORT {
            self.host.clone()
        } else {
            format!("{}:{}", self.host, self.port)
        }
    }

    /// Adresse désignée par l'en-tête `Location` d'une réponse à cette adresse.
    pub fn resolve(&self, location: &str) -> String {
        if split_scheme(location).is_some() {
            return location.to_owned();
        }
        let directory = match self.path.rfind('/') {
            Some(slash) if !location.starts_with('/') => &self.path[..=slash],
            _ => "",
        };
        format!("http://{}{directory}{location}", self.authority())
    }
}

/// Protocole d'une adresse (`http`, `ftp`…), en minuscules ; `None` si elle n'en cite pas.
pub fn url_scheme(text: &str) -> Option<String> {
    split_scheme(text).map(|(scheme, _)| scheme.to_ascii_lowercase())
}

/// Protocole écrit devant `://`, et ce qui suit. Il n'a pas de `/` : seul le premier compte.
fn split_scheme(text: &str) -> Option<(&str, &str)> {
    let (before, after) = text.split_once('/')?;
    let (scheme, rest) = (before.strip_suffix(':')?, after.strip_prefix('/')?);
    let is_part = |byte: u8| byte.is_ascii_alphanumeric() || matches!(byte, b'+' | b'.' | b'-');
    let is_scheme = scheme.starts_with(|first: char| first.is_ascii_alphabetic());
    (is_scheme && scheme.bytes().all(is_part)).then_some((scheme, rest))
}
