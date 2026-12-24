use super::HTML;
use super::apache_config::AccessRules;
use super::error_page::HttpError;
use super::listing::DirectoryListing;
use super::site_path::SitePath;
use crate::calendar::UtcDate;
use crate::vfs::{Credentials, NodeKind, Vfs};
use crate::world::{HttpRequest, HttpResponse};

/// Fichiers d'un site, servis tels quels.
pub(super) struct StaticSite<'a> {
    pub(super) files: &'a Vfs,
    /// nginx refuse les méthodes autres que `GET` et `HEAD` ; Apache répond comme à `GET`.
    pub(super) refuses_writes: bool,
    /// Règles d'Apache, si une configuration est déclarée.
    pub(super) access: Option<&'a AccessRules>,
    pub(super) now: UtcDate,
    /// Nom sous lequel le visiteur désigne le serveur, port compris.
    pub(super) host_header: &'a str,
    /// Signature en bas de la liste d'un dossier.
    pub(super) signature: &'a str,
}

impl StaticSite<'_> {
    pub(super) fn serve(
        &self,
        request: &HttpRequest,
        path: &SitePath,
    ) -> Result<HttpResponse, HttpError> {
        let file = path.file();
        if !is_directory(self.files, &file) {
            return self.serve_file(request, &file);
        }
        if !request.path().ends_with('/') {
            self.check_method(request)?;
            return Ok(self.redirect_to_directory(request));
        }
        let index = path.index_file();
        match self.access {
            Some(access) if !is_file(self.files, &index) => self.list(path, access),
            _ => self.serve_file(request, &index),
        }
    }

    /// La page d'un fichier. Comme dans le moteur TypeScript, il est cherché, puis lu : ces deux parcours du chemin comptent.
    fn serve_file(&self, request: &HttpRequest, file: &str) -> Result<HttpResponse, HttpError> {
        if !is_file(self.files, file) {
            return Err(HttpError::NotFound);
        }
        self.check_method(request)?;
        let text = self.files.read(file, Credentials::shared_root());
        let text = text.map_err(|_| HttpError::NotFound)?;
        Ok(page(content_type(file), text))
    }

    fn redirect_to_directory(&self, request: &HttpRequest) -> HttpResponse {
        let location = format!("http://{}{}/", self.host_header, request.path());
        HttpResponse::new(301, "").with_header("Location", location)
    }

    /// Liste d'un dossier sans page d'accueil, si la configuration d'Apache le permet.
    fn list(&self, path: &SitePath, access: &AccessRules) -> Result<HttpResponse, HttpError> {
        if !access.lists_directories() {
            return Err(HttpError::Forbidden);
        }
        let listing = DirectoryListing {
            files: self.files,
            directory: &path.file(),
            url: path.url(),
            date: self.now,
            signature: self.signature,
        };
        Ok(page("text/html;charset=UTF-8", listing.page()))
    }

    fn check_method(&self, request: &HttpRequest) -> Result<(), HttpError> {
        let is_read = matches!(request.method(), "GET" | "HEAD");
        if self.refuses_writes && !is_read {
            return Err(HttpError::MethodNotAllowed);
        }
        Ok(())
    }
}

/// Vrai pour un dossier, liens suivis.
pub(super) fn is_directory(files: &Vfs, path: &str) -> bool {
    kind(files, path) == Some(NodeKind::Directory)
}

fn is_file(files: &Vfs, path: &str) -> bool {
    kind(files, path) == Some(NodeKind::File)
}

fn kind(files: &Vfs, path: &str) -> Option<NodeKind> {
    let info = files.stat(path, Credentials::shared_root());
    info.ok().map(|info| info.kind())
}

fn page(content_type: &str, body: impl Into<String>) -> HttpResponse {
    HttpResponse::new(200, body).with_header("Content-Type", content_type)
}

fn content_type(file: &str) -> &'static str {
    let file = file.to_ascii_lowercase();
    if file.ends_with(".html") || file.ends_with(".htm") {
        HTML
    } else if file.ends_with(".txt") {
        "text/plain"
    } else {
        "application/octet-stream"
    }
}
