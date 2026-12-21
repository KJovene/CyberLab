//! Réglages lus dans l'environnement et vérifiés au démarrage.

use std::env;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::PathBuf;

use thiserror::Error;
use url::{Host, Url};

/// Valeurs du mode développement : l'interface est servie par Vite, qui transmet `/api` à ce serveur. La base n'est
/// pas celle de l'application Next.js.
const DEV_PUBLIC_URL: &str = "http://localhost:5180";
const DEV_DATABASE_URL: &str = "file:./data/refonte.db";
const DEV_PORT: &str = "4000";

#[derive(Debug, Clone)]
pub struct Config {
    public_url: PublicUrl,
    database_file: PathBuf,
    address: SocketAddr,
}

/// Réglage absent ou invalide. Le message ne cite pas la valeur d'une adresse, qui peut contenir un mot de passe.
#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum ConfigError {
    #[error(
        "{0} est absente. Elle est obligatoire (pour développer : CYBERLAB_MODE=developpement)."
    )]
    Missing(&'static str),
    #[error(
        "CYBERLAB_MODE vaut « {0} » : attendu « production » (par défaut) ou « developpement »."
    )]
    UnknownMode(String),
    #[error(
        "PUBLIC_URL est invalide : attendu l'origine publique du site, en https://, sans chemin, paramètres, ancre ni \
         identifiants (par exemple https://cyberlab.example ; seul http://localhost est admis en http)."
    )]
    InvalidPublicUrl,
    #[error(
        "DATABASE_URL est invalide : attendu le chemin d'un fichier, par exemple file:./data/cyberlab.db."
    )]
    InvalidDatabaseUrl,
    #[error("PORT vaut « {0} » : attendu un nombre de 1 à 65535.")]
    InvalidPort(String),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Mode {
    Production,
    Development,
}

impl Config {
    pub fn from_env() -> Result<Self, ConfigError> {
        Self::read(|name| env::var(name).ok())
    }

    /// `variable` donne la valeur d'une variable d'environnement. Une valeur blanche compte comme absente.
    pub fn read(variable: impl Fn(&str) -> Option<String>) -> Result<Self, ConfigError> {
        let read = |name: &str| {
            let value = variable(name)?.trim().to_owned();
            (!value.is_empty()).then_some(value)
        };
        let mode = Mode::parse(read("CYBERLAB_MODE"))?;
        let setting = |name: &'static str, development: &str| {
            read(name)
                .or_else(|| (mode == Mode::Development).then(|| development.to_owned()))
                .ok_or(ConfigError::Missing(name))
        };
        // En développement, seule cette machine peut joindre le serveur.
        let host = match mode {
            Mode::Production => Ipv4Addr::UNSPECIFIED,
            Mode::Development => Ipv4Addr::LOCALHOST,
        };
        let public_url = PublicUrl::parse(&setting("PUBLIC_URL", DEV_PUBLIC_URL)?)?;
        let database_file = database_file(&setting("DATABASE_URL", DEV_DATABASE_URL)?)?;
        let port = port(setting("PORT", DEV_PORT)?)?;
        Ok(Self {
            public_url,
            database_file,
            address: SocketAddr::new(IpAddr::V4(host), port),
        })
    }

    pub fn public_url(&self) -> &PublicUrl {
        &self.public_url
    }

    pub fn database_file(&self) -> &PathBuf {
        &self.database_file
    }

    /// Adresse d'écoute.
    pub fn address(&self) -> SocketAddr {
        self.address
    }
}

impl Mode {
    fn parse(value: Option<String>) -> Result<Self, ConfigError> {
        match value.as_deref() {
            None | Some("production") => Ok(Self::Production),
            Some("developpement") => Ok(Self::Development),
            Some(other) => Err(ConfigError::UnknownMode(other.to_owned())),
        }
    }
}

/// `file:./data/x.db`, `file:/data/x.db` ou un simple chemin, à partir du dossier courant.
fn database_file(value: &str) -> Result<PathBuf, ConfigError> {
    let path = value.strip_prefix("file:").unwrap_or(value);
    // Une base en mémoire perdrait tout à l'arrêt ; `postgres://…` désigne une autre base.
    let is_file = !path.is_empty() && path != ":memory:" && !path.contains("://");
    is_file
        .then(|| PathBuf::from(path))
        .ok_or(ConfigError::InvalidDatabaseUrl)
}

fn port(value: String) -> Result<u16, ConfigError> {
    match value.parse() {
        Ok(port) if port > 0 => Ok(port),
        _ => Err(ConfigError::InvalidPort(value)),
    }
}

/// Origine publique du site, telle que les navigateurs l'envoient dans l'en-tête `Origin`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PublicUrl {
    origin: String,
    is_secure: bool,
}

impl PublicUrl {
    pub fn parse(value: &str) -> Result<Self, ConfigError> {
        let url = Url::parse(value).map_err(|_| ConfigError::InvalidPublicUrl)?;
        let is_secure = url.scheme() == "https";
        let is_local = url.scheme() == "http" && url.host() == Some(Host::Domain("localhost"));
        let is_origin_only = url.path() == "/"
            && !value.contains(['?', '#'])
            && url.username().is_empty()
            && url.password().is_none();
        if (is_secure || is_local) && is_origin_only {
            Ok(Self {
                origin: url.origin().ascii_serialization(),
                is_secure,
            })
        } else {
            Err(ConfigError::InvalidPublicUrl)
        }
    }

    pub fn origin(&self) -> &str {
        &self.origin
    }

    /// Le site est servi en HTTPS ; faux seulement pour `http://localhost`.
    pub fn is_secure(&self) -> bool {
        self.is_secure
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(variables: &[(&str, &str)]) -> Result<Config, ConfigError> {
        Config::read(|name| {
            let found = variables.iter().find(|(key, _)| *key == name);
            found.map(|(_, value)| (*value).to_owned())
        })
    }

    const PRODUCTION: [(&str, &str); 3] = [
        ("PUBLIC_URL", "https://cyberlab.example"),
        ("DATABASE_URL", "file:/data/cyberlab.db"),
        ("PORT", "8080"),
    ];

    #[test]
    fn une_configuration_complete_est_lue() {
        let config = read(&PRODUCTION).unwrap();
        assert_eq!(config.public_url().origin(), "https://cyberlab.example");
        assert!(config.public_url().is_secure());
        assert_eq!(config.database_file(), &PathBuf::from("/data/cyberlab.db"));
        assert_eq!(config.address().to_string(), "0.0.0.0:8080");
    }

    #[test]
    fn sans_mode_chaque_reglage_est_obligatoire() {
        for missing in ["PUBLIC_URL", "DATABASE_URL", "PORT"] {
            let mut others: Vec<(&str, &str)> = PRODUCTION.to_vec();
            others.retain(|(name, _)| *name != missing);
            assert_eq!(read(&others).unwrap_err(), ConfigError::Missing(missing));
            others.push((missing, "  "));
            assert_eq!(read(&others).unwrap_err(), ConfigError::Missing(missing));
        }
    }

    #[test]
    fn le_mode_developpement_se_demande_et_complete_les_reglages() {
        let config = read(&[("CYBERLAB_MODE", "developpement")]).unwrap();
        assert_eq!(config.public_url().origin(), "http://localhost:5180");
        assert!(!config.public_url().is_secure());
        assert_eq!(config.database_file(), &PathBuf::from("./data/refonte.db"));
        assert_eq!(config.address().to_string(), "127.0.0.1:4000");

        let error = read(&[("CYBERLAB_MODE", "dev")]).unwrap_err();
        assert_eq!(error, ConfigError::UnknownMode("dev".to_owned()));
        let error = read(&[("CYBERLAB_MODE", "production")]).unwrap_err();
        assert_eq!(error, ConfigError::Missing("PUBLIC_URL"));
    }

    #[test]
    fn l_adresse_publique_est_une_origine_https_ou_localhost() {
        for (value, origin) in [
            ("https://cyberlab.example/", "https://cyberlab.example"),
            ("https://CyberLab.example:443", "https://cyberlab.example"),
            (
                "https://cyberlab.example:8443",
                "https://cyberlab.example:8443",
            ),
            ("http://localhost:3000", "http://localhost:3000"),
        ] {
            assert_eq!(PublicUrl::parse(value).unwrap().origin(), origin);
        }
        for value in [
            "cyberlab.example",
            "http://cyberlab.example",
            "http://localhost.example",
            "ftp://localhost",
            "https://cyberlab.example/jeu",
            "https://cyberlab.example?",
            "https://cyberlab.example/#",
            "https://moi:secret@cyberlab.example",
        ] {
            let error = PublicUrl::parse(value).unwrap_err();
            assert_eq!(error, ConfigError::InvalidPublicUrl, "{value}");
            assert!(!error.to_string().contains("secret"));
        }
    }

    #[test]
    fn la_base_est_un_fichier_et_le_port_un_nombre() {
        for (value, expected) in [
            ("file:./data/x.db", "./data/x.db"),
            ("file:/data/x.db", "/data/x.db"),
            ("x.db", "x.db"),
        ] {
            assert_eq!(database_file(value), Ok(PathBuf::from(expected)));
        }
        for value in [
            "file:",
            ":memory:",
            "file::memory:",
            "postgres://moi:secret@h/x",
        ] {
            assert_eq!(database_file(value), Err(ConfigError::InvalidDatabaseUrl));
        }
        for value in ["0", "65536", "-1", "http"] {
            let error = port(value.to_owned()).unwrap_err();
            assert_eq!(error, ConfigError::InvalidPort(value.to_owned()));
        }
    }
}
