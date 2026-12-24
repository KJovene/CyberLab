use crate::vfs::{Credentials, OpenedText, Vfs, WriteState};

/// Travail compté pour vérifier qu'un fichier n'a pas changé, en caractères, pour chaque `/` de son chemin, et pour chaque
/// nom d'un dossier. Les autres caractères du chemin comptent pour un huitième.
const CHECK_COST: u64 = 32;
const SLASH_COST: u64 = 2;
const NAME_COST: u64 = 8;

/// Fichier ou dossier lu pour connaître les règles, tel qu'il a été trouvé.
#[derive(Debug, Clone)]
pub(super) struct Source {
    path: String,
    /// Travail à compter pour vérifier que rien n'a changé à ce chemin.
    check_cost: u64,
    found: Found,
}

#[derive(Debug, Clone)]
enum Found {
    /// Premier fichier lu. Sans état, il est vide ou absent : rien n'y était écrit.
    Main(Option<WriteState>),
    Included(Option<WriteState>),
    /// Dossier inclus, et les noms qui y sont lus.
    Directory(Vec<String>),
}

/// Trouve les fichiers des règles, pour les lire ou pour vérifier qu'ils n'ont pas changé : dans les deux cas, les mêmes
/// chemins sont parcourus.
pub(super) struct SourceReader<'a> {
    files: &'a Vfs,
    /// Composants de chemin que le moteur TypeScript parcourt en plus : il cherche deux fois un fichier inclus, une fois
    /// pour savoir si c'en est un, une fois pour le lire.
    pub(super) repeated_steps: u64,
}

impl<'a> SourceReader<'a> {
    pub(super) fn new(files: &'a Vfs) -> Self {
        Self {
            files,
            repeated_steps: 0,
        }
    }

    /// Composants de chemin parcourus sur ce disque depuis le début de la partie.
    pub(super) fn steps(&self) -> u64 {
        self.files.steps()
    }

    pub(super) fn read_main(&self, path: &str) -> (&'a str, Source) {
        let opened = self.files.open_text(path);
        (opened.text, Source::new(path, Found::Main(opened.state)))
    }

    /// Lit un fichier inclus ; un fichier absent est vide.
    pub(super) fn read_included(&mut self, path: &str) -> (&'a str, Source) {
        let opened = self.open_included(path);
        (
            opened.text,
            Source::new(path, Found::Included(opened.state)),
        )
    }

    /// Noms à lire dans un dossier, triés, et leur nombre avec ceux qui sont ignorés.
    pub(super) fn list(&self, path: &str) -> (Vec<&'a str>, u64, Source) {
        let (names, count) = self.names(path);
        let kept = names.iter().map(|name| (*name).to_owned()).collect();
        (names, count, Source::new(path, Found::Directory(kept)))
    }

    /// Vrai si relire ces fichiers donnerait la même chose. `charge` reçoit le travail fait, sans les chemins.
    pub(super) fn are_unchanged(&mut self, sources: &[Source], charge: &mut u64) -> bool {
        sources.iter().all(|source| {
            *charge += source.check_cost;
            match &source.found {
                Found::Main(state) => self.files.open_text(&source.path).state == *state,
                Found::Included(state) => self.open_included(&source.path).state == *state,
                Found::Directory(known) => {
                    let (names, count) = self.names(&source.path);
                    *charge += count * NAME_COST;
                    names == *known
                }
            }
        })
    }

    fn open_included(&mut self, path: &str) -> OpenedText<'a> {
        let start = self.steps();
        let opened = self.files.open_text(path);
        if opened.is_file {
            self.repeated_steps += self.steps() - start;
        }
        opened
    }

    fn names(&self, path: &str) -> (Vec<&'a str>, u64) {
        let names = self.files.list(path, Credentials::shared_root());
        let mut names = names.unwrap_or_default();
        let count = names.len() as u64;
        // Comme sudo : les noms qui finissent par « ~ » ou contiennent un point sont ignorés.
        names.retain(|name| !name.ends_with('~') && !name.contains('.'));
        (names, count)
    }
}

impl Source {
    fn new(path: &str, found: Found) -> Self {
        let slashes = path.bytes().filter(|byte| *byte == b'/').count() as u64;
        Self {
            path: path.to_owned(),
            check_cost: CHECK_COST + slashes * SLASH_COST + path.len() as u64 / 8,
            found,
        }
    }

    /// Place occupée en mémoire, en caractères.
    pub(super) fn weight(&self) -> u64 {
        let names = match &self.found {
            Found::Directory(names) => names.iter().map(|name| 24 + name.len()).sum(),
            Found::Main(_) | Found::Included(_) => 0,
        };
        (size_of::<Self>() + self.path.len() + names) as u64
    }
}
