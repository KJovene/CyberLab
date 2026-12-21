use serde_json::{Map, Value};

use super::rules::{json, utf16_length};

const MAX_CALL_LENGTH: usize = 8_192;
const MAX_HOST_LENGTH: usize = 253;
const MAX_METHOD_LENGTH: usize = 16;

/// Appel réseau d'un script, tel que le navigateur l'enregistre : rien ne manque et rien n'est en trop.
pub(super) fn is_valid_net_call(call: &Value) -> bool {
    let Some(fields) = call.as_object() else {
        return false;
    };
    let is_well_formed = match text(fields, "kind") {
        Some("http") => {
            has_only(
                fields,
                &["kind", "host", "port", "method", "path", "headers", "body"],
            ) && has_port(fields)
                && text(fields, "method").is_some_and(is_method)
                && text(fields, "path").is_some()
                && text(fields, "body").is_some()
                && has_text_headers(fields)
        }
        Some("tcp") => {
            has_only(fields, &["kind", "host", "port", "send"])
                && has_port(fields)
                && fields.get("send").is_none_or(Value::is_string)
        }
        Some("dns") => has_only(fields, &["kind", "host"]),
        _ => false,
    };
    is_well_formed
        && text(fields, "host")
            .is_some_and(|host| (1..=MAX_HOST_LENGTH).contains(&utf16_length(host)))
        && utf16_length(&json(call)) <= MAX_CALL_LENGTH
}

fn text<'a>(fields: &'a Map<String, Value>, name: &str) -> Option<&'a str> {
    fields.get(name).and_then(Value::as_str)
}

fn has_only(fields: &Map<String, Value>, names: &[&str]) -> bool {
    fields.keys().all(|name| names.contains(&name.as_str()))
}

fn has_port(fields: &Map<String, Value>) -> bool {
    let port = fields.get("port").and_then(Value::as_u64);
    port.is_some_and(|port| (1..=65_535).contains(&port))
}

fn has_text_headers(fields: &Map<String, Value>) -> bool {
    let headers = fields.get("headers").and_then(Value::as_object);
    headers.is_some_and(|headers| headers.values().all(Value::is_string))
}

fn is_method(method: &str) -> bool {
    (1..=MAX_METHOD_LENGTH).contains(&method.len())
        && method.bytes().all(|byte| byte.is_ascii_alphabetic())
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    /// `call` avec un champ remplacé, ou retiré si `value` est `None`.
    fn changed(call: &Value, field: &str, value: Option<Value>) -> Value {
        let mut fields = call.as_object().unwrap().clone();
        match value {
            Some(value) => fields.insert(field.to_owned(), value),
            None => fields.remove(field),
        };
        Value::Object(fields)
    }

    fn http() -> Value {
        json!({
            "kind": "http", "host": "10.10.0.10", "port": 80, "method": "GET", "path": "/",
            "headers": { "Host": "10.10.0.10" }, "body": "",
        })
    }

    fn tcp() -> Value {
        json!({ "kind": "tcp", "host": "10.10.0.10", "port": 22 })
    }

    #[test]
    fn les_trois_sortes_d_appel_sont_acceptees() {
        let send = changed(&tcp(), "send", Some(json!("GET /\r\n")));
        let dns = json!({ "kind": "dns", "host": "web01" });
        for call in [http(), tcp(), send, dns] {
            assert!(is_valid_net_call(&call), "{call}");
        }
        for port in [1, 65_535] {
            assert!(is_valid_net_call(&changed(
                &tcp(),
                "port",
                Some(json!(port))
            )));
        }
        let longest = json!("h".repeat(253));
        assert!(is_valid_net_call(&changed(&tcp(), "host", Some(longest))));
    }

    #[test]
    fn un_champ_absent_en_trop_ou_hors_limites_fait_refuser_l_appel() {
        for field in ["kind", "host", "port", "method", "path", "headers", "body"] {
            assert!(
                !is_valid_net_call(&changed(&http(), field, None)),
                "{field}"
            );
        }
        for (call, field, value) in [
            (http(), "extra", json!(1)),
            (tcp(), "extra", json!(1)),
            (json!({ "kind": "dns", "host": "h" }), "port", json!(1)),
            (tcp(), "kind", json!("ftp")),
            (tcp(), "port", json!(0)),
            (tcp(), "port", json!(65_536)),
            (tcp(), "port", json!(22.5)),
            (tcp(), "port", json!("22")),
            (tcp(), "send", Value::Null),
            (tcp(), "host", json!("")),
            (tcp(), "host", json!("h".repeat(254))),
            (http(), "method", json!("")),
            (http(), "method", json!("G T")),
            (http(), "method", json!("G".repeat(17))),
            (http(), "headers", json!([])),
            (http(), "headers", json!({ "Host": 1 })),
        ] {
            let call = changed(&call, field, Some(value));
            assert!(!is_valid_net_call(&call), "{call}");
        }
        assert!(!is_valid_net_call(&json!("tcp")));
    }

    #[test]
    fn un_appel_est_limite_a_8192_unites_utf_16() {
        let empty = json(&changed(&tcp(), "send", Some(json!("")))).len();
        let sending = |length| changed(&tcp(), "send", Some(json!("é".repeat(length))));
        assert!(is_valid_net_call(&sending(8_192 - empty)));
        assert!(!is_valid_net_call(&sending(8_193 - empty)));
    }
}
