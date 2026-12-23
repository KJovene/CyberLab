//! Serveurs web simulés (Apache et nginx) et formats de HTTP.

mod apache_config;
mod error_page;
mod form;
mod header_rule;
mod listing;
mod server;
mod site_path;
mod software;
mod static_site;
mod status;
#[cfg(test)]
mod tests;
mod url;

/// Type d'une page, sauf indication contraire.
const HTML: &str = "text/html; charset=UTF-8";

pub use server::HttpService;
pub use status::response_head;
pub use url::{BadUrl, Url, url_scheme};
