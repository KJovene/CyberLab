/// Dossier du disque qui contient les pages d'un site.
const WEB_ROOT: &str = "/var/www/html";
const INDEX: &str = "index.html";

/// Chemin demandé à un site, et le fichier du disque qui lui correspond.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct SitePath {
    /// Sans `/` superflu ni final ; vide pour l'accueil.
    url: String,
}

impl SitePath {
    /// `None` si le chemin remonte (`..`) : il pourrait sortir du site.
    pub(super) fn parse(path: &str) -> Option<Self> {
        let mut url = String::with_capacity(path.len());
        for name in components(path) {
            if name == ".." {
                return None;
            }
            url.push('/');
            url.push_str(name);
        }
        Some(Self { url })
    }

    pub(super) fn url(&self) -> &str {
        &self.url
    }

    /// Chemin du disque, sans `/` final.
    pub(super) fn file(&self) -> String {
        format!("{WEB_ROOT}{}", self.url)
    }

    /// Page d'accueil du dossier.
    pub(super) fn index_file(&self) -> String {
        format!("{}/{INDEX}", self.file())
    }
}

/// Noms qui composent un chemin, sans les `/` répétés.
pub(super) fn components(path: &str) -> impl Iterator<Item = &str> {
    path.split('/').filter(|name| !name.is_empty())
}
