/// Logiciel d'un serveur web, d'après sa version telle que `nmap` l'affiche.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct Software {
    header: String,
}

impl Software {
    /// « Apache httpd 2.4.52 ((Ubuntu)) » s'annonce « Apache/2.4.52 (Ubuntu) », « nginx 1.18.0 »
    /// « nginx/1.18.0 ».
    pub(super) fn from_version(version: &str) -> Self {
        let header = match version.strip_prefix("Apache httpd ") {
            Some(release) => {
                let release = release.replacen("((", "(", 1).replacen("))", ")", 1);
                format!("Apache/{release}")
            }
            None => version.replacen(' ', "/", 1),
        };
        Self { header }
    }

    /// Valeur de l'en-tête `Server`.
    pub(super) fn header(&self) -> &str {
        &self.header
    }

    /// Les autres serveurs se comportent comme Apache.
    pub(super) fn is_nginx(&self) -> bool {
        self.header.to_ascii_lowercase().starts_with("nginx")
    }
}
