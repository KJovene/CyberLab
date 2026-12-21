//! Services des mondes d'essai, décrits en données : `tools/corpus/trial/services.ts`.

use std::rc::Rc;

use cyberlab_engine::services::TcpService;
use cyberlab_engine::services::http::HttpService;
use cyberlab_engine::world::{HttpRequest, HttpResponse, Service, ServiceContext};
use serde::Deserialize;
use serde_json::json;

#[derive(Debug, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "lowercase",
    rename_all_fields = "camelCase"
)]
pub enum ServiceSpec {
    Tcp {
        port: u16,
        name: String,
        version: String,
    },
    Http {
        port: u16,
        version: String,
        apache_config: Vec<String>,
        routes: Vec<RouteSpec>,
    },
}

#[derive(Debug, Deserialize)]
pub struct RouteSpec {
    method: String,
    path: String,
    #[serde(flatten)]
    answer: Answer,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
enum Answer {
    Fixed {
        status: u16,
        headers: Vec<(String, String)>,
        body: String,
    },
    /// Renvoie ce que le service a compris de la requête.
    Echo,
}

impl ServiceSpec {
    /// Le service décrit ; les routes vivent aussi longtemps que leur description.
    pub fn build(&'static self) -> Rc<dyn Service> {
        match self {
            Self::Tcp {
                port,
                name,
                version,
            } => Rc::new(TcpService::new(*port, name, version)),
            Self::Http {
                port,
                version,
                apache_config,
                routes,
            } => Rc::new(website(*port, version, apache_config, routes)),
        }
    }
}

fn website(
    port: u16,
    version: &str,
    apache_config: &[String],
    routes: &'static [RouteSpec],
) -> HttpService {
    let mut site = HttpService::new(version).on_port(port);
    for path in apache_config {
        site = site.apache_config(path);
    }
    for route in routes {
        site = match &route.answer {
            Answer::Echo => site.route(&route.method, &route.path, echo),
            Answer::Fixed {
                status,
                headers,
                body,
            } => site.route(&route.method, &route.path, move |_, _| {
                let response = HttpResponse::new(*status, body);
                headers.iter().fold(response, |response, (name, value)| {
                    response.with_header(name, value)
                })
            }),
        };
    }
    site
}

fn echo(request: &HttpRequest, _: &mut ServiceContext<'_>) -> HttpResponse {
    let seen = json!([
        request.method(),
        request.path(),
        request.query().iter().collect::<Vec<_>>(),
        request.form().iter().collect::<Vec<_>>(),
        request.body(),
        request.headers().get("Host"),
    ]);
    HttpResponse::new(200, format!("{seen}\n"))
}
