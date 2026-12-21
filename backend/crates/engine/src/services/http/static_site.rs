use super::apache_config::AccessRules;
use super::error_page::{HTML, HttpError};
use super::listing::DirectoryListing;
use super::site_path::SitePath;
use crate::calendar::UtcDate;
use crate::vfs::{Credentials, NodeKind, Vfs};
use crate::world::{Headers, HttpRequest, HttpResponse};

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
        if !is_directory(self.files, &path.file()) {
            return self.serve_file(request, &path.file());
        }
        if !request.path().ends_with('/') {
            self.check_method(request)?;
            return Ok(self.redirect_to_directory(request));
        }
        match self.serve_file(request, &path.index_file()) {
            Err(HttpError::NotFound) => self.list(path),
            served => served,
        }
    }

    fn serve_file(&self, request: &HttpRequest, file: &str) -> Result<HttpResponse, HttpError> {
        let text = self.files.read(file, &Credentials::root());
        let text = text.map_err(|_| HttpError::NotFound)?;
        self.check_method(request)?;
        Ok(page(content_type(file), text))
    }

    fn redirect_to_directory(&self, request: &HttpRequest) -> HttpResponse {
        let location = format!("http://{}{}/", self.host_header, request.path());
        let mut headers = Headers::default();
        headers.set("Location", location);
        headers.set("Content-Type", HTML);
        HttpResponse::new(301, headers, "")
    }

    /// Liste d'un dossier sans page d'accueil, si la configuration d'Apache le permet.
    fn list(&self, path: &SitePath) -> Result<HttpResponse, HttpError> {
        let access = self.access.ok_or(HttpError::NotFound)?;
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
    let info = files.stat(path, &Credentials::root());
    info.is_ok_and(|info| info.kind() == NodeKind::Directory)
}

fn page(content_type: &str, body: impl Into<String>) -> HttpResponse {
    let mut headers = Headers::default();
    headers.set("Content-Type", content_type);
    HttpResponse::new(200, headers, body)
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
