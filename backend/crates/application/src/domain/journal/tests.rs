use cyberlab_engine::game::SavedAction;
use serde_json::{Map, Value, json};

use super::*;

fn check(actions: Vec<Value>) -> Result<RunJournal, JournalError> {
    RunJournal::read(&json!(actions).to_string())
}

fn is_accepted(actions: &[Value]) -> bool {
    check(actions.to_vec()).is_ok()
}

fn cmd(line: &str) -> Value {
    json!({ "type": "cmd", "line": line })
}

fn script() -> Value {
    json!({
        "type": "script", "lang": "python", "file": "outils/scan.py",
        "calls": [{ "kind": "tcp", "host": "10.10.0.10", "port": 80 }],
        "stdout": "80 ouvert\n", "stderr": "", "exitCode": 0,
    })
}

fn edit(content: &str) -> Value {
    json!({ "type": "fix-edit", "host": "web", "path": "/etc/site.conf", "content": content })
}

fn write(path: &str, content: &str) -> Value {
    json!({ "type": "file-write", "path": path, "content": content })
}

fn with(mut action: Value, field: &str, value: Value) -> Value {
    action[field] = value;
    action
}

#[test]
fn chaque_type_connu_bien_forme_est_garde_tel_quel() {
    let actions = vec![
        cmd("ls"),
        json!({ "type": "hint" }),
        json!({ "type": "interrupt" }),
        write("outils/scan-v2.sh", "#!/bin/bash\n"),
        edit("é"),
        json!({ "type": "fix-check" }),
        json!({ "type": "fix-reveal" }),
        script(),
    ];
    let journal = check(actions.clone()).unwrap();
    assert!(
        journal
            .0
            .iter()
            .all(|action| matches!(action, SavedAction::Known(_)))
    );
    assert_eq!(json!(journal.into_actions()), json!(actions));
}

#[test]
fn un_type_connu_mal_forme_est_refuse() {
    for (kind, needs_fields) in [
        ("cmd", true),
        ("hint", false),
        ("interrupt", false),
        ("file-write", true),
        ("fix-edit", true),
        ("fix-check", false),
        ("fix-reveal", false),
        ("script", true),
    ] {
        let malformed = json!({ "type": kind, "line": 3, "path": 3, "lang": 3 });
        assert_eq!(is_accepted(&[malformed]), !needs_fields, "{kind}");
    }
    for action in [
        json!({ "type": 5 }),
        json!({}),
        json!("ls"),
        Value::Null,
        json!([]),
    ] {
        assert!(!is_accepted(std::slice::from_ref(&action)), "{action}");
    }
}

#[test]
fn une_ligne_compte_500_unites_utf_16_au_plus() {
    for character in ["a", "é", "\u{1}"] {
        assert!(is_accepted(&[cmd(&character.repeat(500))]));
        assert!(!is_accepted(&[cmd(&character.repeat(501))]));
    }
    // Un emoji en compte deux.
    assert!(is_accepted(&[cmd(&"🔑".repeat(250))]));
    assert!(!is_accepted(&[cmd(&"🔑".repeat(251))]));
}

#[test]
fn une_partie_compte_2000_actions_au_plus() {
    let hints = |count| vec![json!({ "type": "hint" }); count];
    assert!(is_accepted(&hints(2_000)));
    assert_eq!(check(hints(2_001)), Err(JournalError::TooManyActions));
}

#[test]
fn une_action_inconnue_est_gardee_dans_sa_limite_de_taille() {
    let foreign: Value =
        serde_json::from_str(r#"{"type":"fix","__proto__":{"a":1},"n":1.5}"#).unwrap();
    let journal = check(vec![foreign.clone()]).unwrap();
    assert_eq!(json!(journal.into_actions()), json!([foreign]));

    let envelope = json!({ "type": "fix", "data": "" }).to_string().len();
    let data = |bytes| json!({ "type": "fix", "data": "x".repeat(bytes) });
    assert!(is_accepted(&[data(2_048 - envelope)]));
    assert!(!is_accepted(&[data(2_049 - envelope)]));
    // La limite est en octets : « é » en pèse deux.
    assert!(!is_accepted(&[
        json!({ "type": "fix", "data": "é".repeat(1_020) })
    ]));

    assert!(is_accepted(&[json!({ "type": "x".repeat(64) })]));
    assert!(!is_accepted(&[json!({ "type": "x".repeat(65) })]));
    assert!(!is_accepted(&[json!({ "type": "" })]));
}

#[test]
fn un_script_hors_limites_est_refuse() {
    let call = json!({ "kind": "dns", "host": "web" });
    for (field, value, accepted) in [
        ("calls", json!(vec![call.clone(); 500]), true),
        ("calls", json!(vec![call.clone(); 501]), false),
        ("calls", json!([{ "kind": "ftp", "host": "h" }]), false),
        ("stdout", json!("é".repeat(20_000)), true),
        ("stdout", json!("x".repeat(20_001)), false),
        ("stderr", json!("x".repeat(20_001)), false),
        ("file", json!("a.js"), false),
        ("file", json!("a.sh"), false),
        ("lang", json!("ruby"), false),
        ("exitCode", json!(255), true),
        ("exitCode", json!(256), false),
        ("exitCode", json!(-1), false),
        ("exitCode", json!(1.5), false),
    ] {
        let action = with(script(), field, value);
        assert_eq!(is_accepted(&[action]), accepted, "{field}");
    }
    let js = with(with(script(), "lang", json!("js")), "file", json!("a.js"));
    assert!(is_accepted(&[js]));
}

#[test]
fn un_fichier_ou_une_correction_hors_limites_est_refuse() {
    let three_bytes = "€".repeat(100_000 / 3);
    for (action, accepted) in [
        (write("a.sh", &"x".repeat(100_000)), true),
        (write("a.sh", &"x".repeat(100_001)), false),
        (write("a.sh", &three_bytes), true),
        (write("a.sh", &"é".repeat(50_001)), false),
        (write("../a.sh", ""), false),
        (write("a.py", ""), false),
        (edit(&"x".repeat(100_000)), true),
        (edit(&"é".repeat(50_001)), false),
        (with(edit(""), "host", json!("h".repeat(255))), true),
        (with(edit(""), "host", json!("h".repeat(256))), false),
        (with(edit(""), "path", json!("p".repeat(1_024))), true),
        (with(edit(""), "path", json!("p".repeat(1_025))), false),
    ] {
        let label = action.to_string().chars().take(80).collect::<String>();
        assert_eq!(is_accepted(&[action]), accepted, "{label}");
    }
}

#[test]
fn une_action_trop_imbriquee_est_refusee() {
    let nested = |depth: usize| {
        let (open, close) = ("[".repeat(depth), "]".repeat(depth));
        RunJournal::read(&format!(r#"[{{"type":"futur","x":{open}{close}}}]"#))
    };
    // L'objet lui-même compte pour un niveau.
    let deepest = json!(nested(125).unwrap().into_actions()).to_string();
    assert!(serde_json::from_str::<Value>(&deepest).is_ok());
    assert_eq!(nested(126), Err(JournalError::InvalidAction));
    assert_eq!(nested(100_000), Err(JournalError::InvalidAction));
}

#[test]
fn le_nombre_d_elements_est_limite_pour_toute_la_partie() {
    // Champs en trop d'une action connue : ignorés, mais pas gratuits.
    let hint = |values: usize| json!({ "type": "hint", "x": vec![0; values - 2] });
    assert!(is_accepted(&[hint(100_000)]));
    assert!(!is_accepted(&[hint(100_001)]));
    assert!(is_accepted(&vec![hint(20_000); 5]));
    let mut too_many = vec![hint(20_000); 5];
    too_many.push(json!({ "type": "hint" }));
    assert!(!is_accepted(&too_many));
}

#[test]
fn un_script_de_500_requetes_avec_beaucoup_d_en_tetes_est_accepte() {
    // Ceux que Python ajoute de lui-même, plus 28 au choix du joueur.
    let usual = [
        "Host",
        "User-Agent",
        "Accept",
        "Accept-Encoding",
        "Connection",
    ];
    let names = usual.map(str::to_owned).into_iter();
    let names = names.chain((0..28).map(|number| format!("X-En-Tete-{number}")));
    let headers: Map<String, Value> = names.map(|name| (name, json!("valeur"))).collect();
    let call = json!({
        "kind": "http", "host": "10.10.0.10", "port": 80, "method": "GET", "path": "/",
        "headers": headers, "body": "",
    });
    let requests = with(script(), "calls", json!(vec![call; 500]));
    assert!(is_accepted(&[requests]));
}

#[test]
fn le_rejeu_ne_recoit_que_le_type_d_une_action_etrangere() {
    let foreign = json!({ "type": "futur", "x": [1, 2] });
    let journal = check(vec![cmd("ls"), foreign.clone()]).unwrap();
    let replayed = json!([cmd("ls"), { "type": "futur" }]);
    assert_eq!(json!(journal.for_replay()), replayed);
    assert_eq!(json!(journal.into_actions()), json!([cmd("ls"), foreign]));
}

#[test]
fn un_nombre_que_rust_ne_sait_pas_lire_rend_l_action_invalide() {
    let read = RunJournal::read(r#"[{"type":"futur","n":1e400}]"#);
    assert_eq!(read, Err(JournalError::InvalidAction));
}

/// Le plus grand nombre de copies de `action` tenant dans `limit` est accepté, une de plus est refusée.
fn assert_run_limit(action: &Value, weight: usize, limit: usize) {
    let most = limit / weight;
    assert!(is_accepted(&vec![action.clone(); most]));
    assert!(!is_accepted(&vec![action.clone(); most + 1]));
}

#[test]
fn les_actions_volumineuses_sont_limitees_pour_toute_la_partie() {
    let length = |action: &Value| action.to_string().encode_utf16().count();

    let calls = json!(vec![json!({ "kind": "dns", "host": "w" }); 500]);
    let scan = with(script(), "calls", calls);
    assert_run_limit(&scan, 500, 5_000);
    let mut one_too_many = vec![scan; 10];
    one_too_many.push(script());
    assert!(!is_accepted(&one_too_many));

    let output = with(script(), "stdout", json!("€".repeat(20_000)));
    assert_run_limit(&output, length(&output), 2_000_000);

    let fix = edit(&"€".repeat(33_333));
    assert_run_limit(&fix, length(&fix), 1_000_000);

    for file in [
        write("a.sh", &"€".repeat(33_333)),
        write("a.sh", &"\u{1}".repeat(16_000)),
    ] {
        assert_run_limit(&file, file.to_string().len() + 1, 1_000_000);
    }
}

#[test]
fn la_virgule_compte_dans_le_poids_d_un_fichier() {
    let envelope = write("a.sh", "").to_string().len();
    let weighing = |bytes: usize| write("a.sh", &"x".repeat(bytes - envelope - 1));
    let mut files = vec![weighing(100_000); 10];
    assert!(is_accepted(&files));
    files[0] = weighing(100_001);
    assert!(!is_accepted(&files));
}

#[test]
fn le_plus_gros_journal_valable_tient_dans_la_taille_maximale() {
    assert_eq!(RunJournal::MAX_JSON_BYTES, 16_129_024);
    let output = with(script(), "stdout", json!("€".repeat(20_000)));
    let scripts = 2_000_000 / output.to_string().encode_utf16().count();
    let mut actions = vec![cmd(&"\u{1}".repeat(500)); 2_000 - scripts];
    actions.extend(vec![output; scripts]);
    assert!(is_accepted(&actions));
    let body = json!({ "actions": actions }).to_string();
    assert!(body.len() <= RunJournal::MAX_JSON_BYTES);
}
