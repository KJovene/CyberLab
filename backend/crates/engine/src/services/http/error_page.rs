use super::software::Software;
use crate::world::{HttpRequest, HttpResponse};

/// Refus d'un serveur web.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum HttpError {
    Forbidden,
    NotFound,
    MethodNotAllowed,
}

/// Pages d'erreur d'un serveur, au format d'Apache ou de nginx.
pub(super) struct ErrorPages<'a> {
    pub(super) software: &'a Software,
    /// Nom sous lequel le visiteur désigne le serveur.
    pub(super) host_name: &'a str,
    pub(super) port: u16,
}

impl ErrorPages<'_> {
    pub(super) fn respond(&self, error: HttpError, request: &HttpRequest) -> HttpResponse {
        let is_nginx = self.software.is_nginx();
        let method_refused = error == HttpError::MethodNotAllowed;
        let body = if is_nginx {
            self.nginx_page(error)
        } else {
            self.apache_page(error, request)
        };
        let response = HttpResponse::new(error.status(), body);
        match (method_refused, is_nginx) {
            (true, true) => response.with_reason("Not Allowed"),
            (true, false) => response.with_header("Allow", "GET,POST,OPTIONS,HEAD"),
            (false, _) => response,
        }
    }

    /// Signature d'Apache en bas de ses pages.
    pub(super) fn signature(&self) -> String {
        let server = self.software.header();
        format!("{server} Server at {} Port {}", self.host_name, self.port)
    }

    fn nginx_page(&self, error: HttpError) -> String {
        let title = match error {
            HttpError::Forbidden => "403 Forbidden",
            HttpError::NotFound => "404 Not Found",
            HttpError::MethodNotAllowed => "405 Not Allowed",
        };
        [
            "<html>",
            &format!("<head><title>{title}</title></head>"),
            "<body>",
            &format!("<center><h1>{title}</h1></center>"),
            &format!("<hr><center>{}</center>", self.software.header()),
            "</body>",
            "</html>",
            "",
        ]
        .join("\r\n")
    }

    fn apache_page(&self, error: HttpError, request: &HttpRequest) -> String {
        let (heading, message) = match error {
            HttpError::Forbidden => (
                "Forbidden",
                "You don't have permission to access this resource.".to_owned(),
            ),
            HttpError::NotFound => (
                "Not Found",
                format!(
                    "The requested URL {} was not found on this server.",
                    request.path()
                ),
            ),
            HttpError::MethodNotAllowed => (
                "Method Not Allowed",
                format!(
                    "The requested method {} is not allowed for this URL.",
                    request.method()
                ),
            ),
        };
        [
            r#"<!DOCTYPE HTML PUBLIC "-//IETF//DTD HTML 2.0//EN">"#,
            "<html><head>",
            &format!("<title>{} {heading}</title>", error.status()),
            "</head><body>",
            &format!("<h1>{heading}</h1>"),
            &format!("<p>{message}</p>"),
            "<hr>",
            &format!("<address>{}</address>", self.signature()),
            "</body></html>",
            "",
        ]
        .join("\n")
    }
}

impl HttpError {
    fn status(self) -> u16 {
        match self {
            Self::Forbidden => 403,
            Self::NotFound => 404,
            Self::MethodNotAllowed => 405,
        }
    }
}
