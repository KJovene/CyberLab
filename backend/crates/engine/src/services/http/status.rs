use crate::world::HttpResponse;

/// Ligne de statut et en-têtes d'une réponse, tels qu'ils passent sur le réseau.
pub fn response_head(response: &HttpResponse) -> String {
    let status = response.status();
    let reason = response.reason().unwrap_or_else(|| reason_phrase(status));
    let mut head = format!("HTTP/1.1 {status} {reason}\r\n");
    for (name, value) in response.headers().iter() {
        head.push_str(&format!("{name}: {value}\r\n"));
    }
    head.push_str("\r\n");
    head
}

/// Texte normalisé d'un code de statut.
fn reason_phrase(status: u16) -> &'static str {
    match status {
        200 => "OK",
        201 => "Created",
        204 => "No Content",
        301 => "Moved Permanently",
        302 => "Found",
        303 => "See Other",
        307 => "Temporary Redirect",
        308 => "Permanent Redirect",
        400 => "Bad Request",
        401 => "Unauthorized",
        403 => "Forbidden",
        404 => "Not Found",
        405 => "Method Not Allowed",
        500 => "Internal Server Error",
        _ => "Unknown",
    }
}
