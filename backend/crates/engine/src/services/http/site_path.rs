use crate::limits::cost;
use crate::vfs::PathNames;

/// Dossier du disque qui contient les pages d'un site.
const WEB_ROOT: &str = "/var/www/html";
const INDEX: &str = "index.html";

/// Travail de garder un nom d'un chemin demandé.
const NAME_COST: u64 = 1;

/// Chemin demandé à un site, et le fichier du disque qui lui correspond.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct SitePath {
    /// Sans `/` superflu ni final ; vide pour l'accueil.
    url: String,
}

impl SitePath {
    /// `None` si le chemin remonte (`..`) : il pourrait sortir du site. Ajoute à `work` le travail de le lire.
    pub(super) fn parse(path: &str, work: &mut u64) -> Option<Self> {
        let mut url = String::with_capacity(path.len());
        let mut names = PathNames::of(path);
        let mut kept = 0;
        let climbs = names.any(|name| {
            if name == ".." {
                return true;
            }
            url.push('/');
            url.push_str(name);
            kept += 1;
            false
        });
        *work += names.work() + kept * NAME_COST + cost::measured(url.len());
        (!climbs).then_some(Self { url })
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
    PathNames::of(path)
}
