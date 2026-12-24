use std::collections::BTreeMap;

use super::form::parse_form;
use crate::limits::cost;
use crate::text::{STOPS_PER_UNIT, next_line, parse_digits};

const DEFAULT_PORT: u16 = 80;

/// Octets permis dans un protocole. Lire cette table prend un temps constant ; comparer chaque octet à trois intervalles, du
/// simple au double selon ce que le navigateur a fait du module.
const SCHEME_PARTS: [bool; 256] = {
    let mut parts = [false; 256];
    let mut byte = 0;
    while byte < 128 {
        parts[byte] =
            (byte as u8).is_ascii_alphanumeric() || matches!(byte as u8, b'+' | b'.' | b'-');
        byte += 1;
    }
    parts
};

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
pub struct BadUrl;

impl Url {
    /// Lit `http://machine:port/chemin?paramètres#ancre`, où seule la machine est obligatoire ; refuse une adresse mal
    /// formée ou d'un autre protocole. Ajoute à `work` le travail de lire, en caractères.
    pub fn parse(text: &str, work: &mut u64) -> Result<Self, BadUrl> {
        match split_scheme(text, work) {
            Some((scheme, rest)) if scheme.eq_ignore_ascii_case("http") => {
                Self::parse_rest(rest, work)
            }
            Some(_) => Err(BadUrl),
            None => Self::parse_rest(text, work),
        }
    }

    /// Lit ce qui suit `http://`, ou une adresse sans protocole : la machine et le port d'abord, le reste ensuite.
    pub fn parse_rest(rest: &str, work: &mut u64) -> Result<Self, BadUrl> {
        let mut authority = rest;
        for end in ['/', '?', '#'] {
            *work += cost::scanned(authority.len());
            authority = authority.split(end).next().unwrap_or(authority);
        }
        *work += cost::scanned(authority.len());
        let (host, port) = match authority.split_once(':') {
            Some((host, port)) => {
                let port = parse_digits(port).filter(|port| *port >= 1);
                (host, port.ok_or(BadUrl)?)
            }
            None => (authority, DEFAULT_PORT),
        };
        if host.is_empty() {
            return Err(BadUrl);
        }
        let after = &rest[authority.len()..];
        *work += cost::scanned(after.len());
        let (after, fragment) = after.split_once('#').unwrap_or((after, ""));
        let mut stops = 0;
        let line_end = next_line(fragment, 0, &mut stops);
        *work += cost::scanned(line_end.unwrap_or(fragment.len())) + stops / STOPS_PER_UNIT;
        if line_end.is_some() {
            return Err(BadUrl);
        }
        let (path, query) = after.split_once('?').unwrap_or((after, ""));
        let path = if path.is_empty() { "/" } else { path };
        Ok(Self {
            host: host.to_owned(),
            port,
            path: path.to_owned(),
            query: parse_form(query, work),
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
        if split_scheme(location, &mut 0).is_some() {
            return location.to_owned();
        }
        let directory = match self.path.rfind('/') {
            Some(slash) if !location.starts_with('/') => &self.path[..=slash],
            _ => "",
        };
        format!("http://{}{directory}{location}", self.authority())
    }
}

/// Protocole d'une adresse (`http`, `ftp`…), en minuscules ; `None` si elle n'en cite pas. Ajoute à `work` le travail de
/// le chercher.
pub fn url_scheme(text: &str, work: &mut u64) -> Option<String> {
    split_scheme(text, work).map(|(scheme, _)| scheme.to_ascii_lowercase())
}

/// Protocole écrit devant `://`, et ce qui suit. Il n'a pas de `/` : seul le premier compte.
fn split_scheme<'t>(text: &'t str, work: &mut u64) -> Option<(&'t str, &'t str)> {
    let slash = text.find('/');
    *work += cost::scanned(slash.unwrap_or(text.len()));
    let (before, after) = (&text[..slash?], &text[slash? + 1..]);
    let (scheme, rest) = (before.strip_suffix(':')?, after.strip_prefix('/')?);
    let other = scheme
        .bytes()
        .position(|byte| !SCHEME_PARTS[usize::from(byte)]);
    *work += cost::searched(other.unwrap_or(scheme.len()));
    let is_scheme =
        other.is_none() && scheme.starts_with(|first: char| first.is_ascii_alphabetic());
    is_scheme.then_some((scheme, rest))
}
