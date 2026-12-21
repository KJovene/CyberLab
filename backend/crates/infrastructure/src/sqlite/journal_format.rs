use cyberlab_application::domain::lenient_json;
use cyberlab_engine::game::SavedAction;
use serde_json::Value;

/// Version du format des journaux écrits par ce serveur (colonne `schema_version`).
pub(super) const VERSION: i64 = 1;

pub(super) fn encode(actions: &[SavedAction]) -> Result<String, serde_json::Error> {
    serde_json::to_string(actions)
}

/// Relit un journal en gardant chaque action telle quelle, même inconnue ou plus longue que la limite actuelle.
/// `None` s'il est illisible : JSON invalide ou trop imbriqué, élément sans type, format d'une autre version.
pub(super) fn decode(text: &str, version: i64) -> Option<Vec<SavedAction>> {
    if version != VERSION {
        return None;
    }
    let Ok(Value::Array(actions)) = lenient_json::parse(text) else {
        return None;
    };
    let has_type = |action: &Value| action.get("type").is_some_and(Value::is_string);
    actions
        .iter()
        .all(has_type)
        .then(|| actions.into_iter().map(SavedAction::from).collect())
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn un_journal_ecrit_se_relit_a_l_identique() {
        let long_line = "a".repeat(600);
        let journal = json!([
            { "type": "cmd", "line": long_line },
            { "type": "note-future", "__proto__": { "a": 1 }, "n": 1e21, "vide": null },
            { "type": "cmd", "line": 42 },
        ]);
        let actions = decode(&journal.to_string(), VERSION).unwrap();
        assert_eq!(json!(actions), journal);
        assert_eq!(decode(&encode(&actions).unwrap(), VERSION), Some(actions));
    }

    #[test]
    fn une_moitie_d_emoji_ne_perd_pas_le_journal() {
        let stored = r#"[{"type":"cmd","line":"echo \ud83d"},{"type":"hint"}]"#;
        let expected = json!([{ "type": "cmd", "line": "echo \u{FFFD}" }, { "type": "hint" }]);
        assert_eq!(json!(decode(stored, VERSION)), expected);
    }

    #[test]
    fn un_journal_illisible_est_signale() {
        let nested = |depth| {
            let (open, close) = ("[".repeat(depth), "]".repeat(depth));
            format!(r#"[{{"type":"futur","x":{open}{close}}}]"#)
        };
        // L'action la plus imbriquée que le serveur accepte de recevoir se relit.
        assert!(decode(&nested(125), VERSION).is_some());
        let deep = nested(126);
        for text in [
            r#"[{"type":"cmd","#,
            r#"{"type":"cmd"}"#,
            r#"[{"type":"cmd","line":"ls"},{"line":"ls"}]"#,
            r#"[{"type":"hint"}, 3]"#,
            r#"[["type"]]"#,
            &deep,
        ] {
            assert_eq!(decode(text, VERSION), None, "{text}");
        }
        assert_eq!(decode("[]", VERSION + 1), None);
        assert_eq!(decode("[]", VERSION), Some(vec![]));
    }
}
