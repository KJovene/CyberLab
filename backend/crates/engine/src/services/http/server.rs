use super::HTML;
use super::apache_config::{AccessRules, ApacheConfig};
use super::error_page::{ErrorPages, HttpError};
use super::form::submitted_form;
use super::site_path::SitePath;
use super::software::Software;
use super::static_site::{StaticSite, is_directory};
use crate::calendar::UtcDate;
use crate::text::is_number;
use crate::world::{Headers, Host, HttpRequest, HttpResponse, Service, ServiceContext};

const DEFAULT_PORT: u16 = 80;
/// En-têtes que le serveur écrit lui-même.
const OWN_HEADERS: [&str; 4] = ["Date", "Server", "Content-Length", "Content-Type"];

type Handler = dyn Fn(&HttpRequest, &mut ServiceContext<'_>) -> HttpResponse;

/// Page calculée par un programme.
struct Route {
    method: &'static str,
    path: &'static str,
    handler: Box<Handler>,
}

/// Serveur web : pages calculées, puis fichiers de `/var/www/html`, relus à chaque requête.
pub struct HttpService {
    port: u16,
    version: String,
    software: Software,
    routes: Vec<Route>,
    config_files: Vec<String>,
}

impl HttpService {
    /// `version` : telle que `nmap -sV` l'affiche ; Apache ou nginx.
    pub fn new(version: impl Into<String>) -> Self {
        let version = version.into();
        Self {
            port: DEFAULT_PORT,
            software: Software::from_version(&version),
            version,
            routes: Vec::new(),
            config_files: Vec::new(),
        }
    }

    pub fn on_port(mut self, port: u16) -> Self {
        self.port = port;
        self
    }

    /// Ajoute une page calculée. Celle de `GET` répond aussi à `HEAD`.
    pub fn route(
        mut self,
        method: &'static str,
        path: &'static str,
        handler: impl Fn(&HttpRequest, &mut ServiceContext<'_>) -> HttpResponse + 'static,
    ) -> Self {
        self.routes.push(Route {
            method,
            path,
            handler: Box::new(handler),
        });
        self
    }

    /// Ajoute un fichier de configuration d'Apache, relu à chaque requête. Sans aucun, un dossier sans page
    /// d'accueil est introuvable.
    pub fn apache_config(mut self, path: impl Into<String>) -> Self {
        self.config_files.push(path.into());
        self
    }

    fn respond(
        &self,
        request: &HttpRequest,
        path: Option<&SitePath>,
        access: Option<&AccessRules>,
        context: &mut ServiceContext<'_>,
    ) -> HttpResponse {
        let host_header = request.headers().get("Host");
        let host_header = host_header.unwrap_or(context.host().ip()).to_owned();
        let errors = ErrorPages {
            software: &self.software,
            host_name: without_port(&host_header),
            port: self.port,
        };
        // Les droits d'accès passent avant les pages calculées.
        if access.is_some_and(AccessRules::is_denied) {
            return errors.respond(HttpError::Forbidden, request);
        }
        if let Some(route) = self.route_for(request) {
            return (route.handler)(request, context);
        }
        let site = StaticSite {
            files: context.host().files(),
            refuses_writes: self.software.is_nginx(),
            access,
            now: UtcDate::from_ms(context.now_ms()),
            host_header: &host_header,
            signature: &errors.signature(),
        };
        path.ok_or(HttpError::NotFound)
            .and_then(|path| site.serve(request, path))
            .unwrap_or_else(|error| errors.respond(error, request))
    }

    fn route_for(&self, request: &HttpRequest) -> Option<&Route> {
        let find = |method: &str| {
            let mut routes = self.routes.iter();
            routes.find(|route| route.method == method && route.path == request.path())
        };
        let fallback = || (request.method() == "HEAD").then(|| find("GET")).flatten();
        find(request.method()).or_else(fallback)
    }

    /// Règles d'Apache pour cette requête ; `None` si aucune configuration n'est déclarée.
    fn access_rules(&self, host: &Host, path: &SitePath) -> Option<AccessRules> {
        if self.config_files.is_empty() {
            return None;
        }
        let read = |file: &String| host.read_text(file).unwrap_or_default();
        let configs: Vec<ApacheConfig> = self
            .config_files
            .iter()
            .map(|file| ApacheConfig::parse(read(file)))
            .collect();
        let file = path.file();
        let directory = if is_directory(host.files(), &file) {
            &file
        } else {
            file.rsplit_once('/').map_or("/", |(parent, _)| parent)
        };
        let url = if path.url().is_empty() {
            "/"
        } else {
            path.url()
        };
        Some(AccessRules::new(&configs, directory, url))
    }

    /// Réponse telle qu'envoyée : en-têtes du serveur d'abord, HTML par défaut, corps retiré pour `HEAD`.
    fn seal(
        &self,
        response: HttpResponse,
        request: &HttpRequest,
        access: Option<&AccessRules>,
        now: UtcDate,
    ) -> HttpResponse {
        let written = response.headers();
        let mut headers = Headers::default();
        headers.set("Date", now.to_http());
        headers.set("Server", self.software.header());
        headers.set("Content-Length", response.body().len().to_string());
        headers.set("Content-Type", written.get("Content-Type").unwrap_or(HTML));
        for (name, value) in written.iter() {
            if !OWN_HEADERS.iter().any(|own| own.eq_ignore_ascii_case(name)) {
                headers.set(name, value);
            }
        }
        for rule in access.map(AccessRules::headers).unwrap_or_default() {
            rule.apply(&mut headers, response.status());
        }
        let sealed = response.with_headers(headers);
        if request.method() == "HEAD" {
            sealed.without_body()
        } else {
            sealed
        }
    }
}

impl Service for HttpService {
    fn port(&self) -> u16 {
        self.port
    }

    fn name(&self) -> &str {
        "http"
    }

    fn version(&self) -> &str {
        &self.version
    }

    fn handle_http(
        &self,
        request: &HttpRequest,
        context: &mut ServiceContext<'_>,
    ) -> Option<HttpResponse> {
        let mut work = 0;
        let form = submitted_form(request, &mut work);
        // Une requête sans formulaire, presque toujours, n'est pas recopiée.
        let filled;
        let request = if form == *request.form() {
            request
        } else {
            filled = request.clone().with_form(form);
            &filled
        };
        let path = SitePath::parse(request.path(), &mut work);
        context.note_work(work);
        let access = path
            .as_ref()
            .and_then(|path| self.access_rules(context.host(), path));
        let response = self.respond(request, path.as_ref(), access.as_ref(), context);
        let now = UtcDate::from_ms(context.now_ms());
        Some(self.seal(response, request, access.as_ref(), now))
    }
}

/// `web01:8080` sans son port.
fn without_port(host_header: &str) -> &str {
    match host_header.rsplit_once(':') {
        Some((name, port)) if is_number(port) => name,
        _ => host_header,
    }
}
