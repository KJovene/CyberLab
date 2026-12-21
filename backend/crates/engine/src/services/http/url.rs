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

impl Url {
    /// Lit `http://machine:port/chemin?paramètres#ancre`, où seule la machine est obligatoire ; `None` si
    /// l'adresse est mal formée ou d'un autre protocole.
    pub fn parse(text: &str) -> Option<Self> {
        let rest = match split_scheme(text) {
            Some((scheme, rest)) if scheme.eq_ignore_ascii_case("http") => rest,
            Some(_) => return None,
            None => text,
        };
        let (rest, fragment) = rest.split_once('#').unwrap_or((rest, ""));
        if fragment.contains(LINE_ENDS) {
            return None;
        }
        let (rest, query) = rest.split_once('?').unwrap_or((rest, ""));
        let (authority, path) = match rest.find('/') {
            Some(slash) => rest.split_at(slash),
            None => (rest, "/"),
        };
        let (host, port) = match authority.split_once(':') {
            Some((host, port)) => (host, parse_digits(port).filter(|port| *port >= 1)?),
            None => (authority, DEFAULT_PORT),
        };
        if host.is_empty() {
            return None;
        }
        Some(Self {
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

fn split_scheme(text: &str) -> Option<(&str, &str)> {
    let (scheme, rest) = text.split_once("://")?;
    let is_scheme = scheme.starts_with(|c: char| c.is_ascii_alphabetic())
        && scheme
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "+.-".contains(c));
    is_scheme.then_some((scheme, rest))
}
