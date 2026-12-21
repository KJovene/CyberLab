use std::collections::BTreeMap;

use super::*;

const PATHS: [&str; 3] = ["/tmp/a", "/tmp/b", "/tmp/c"];

#[test]
fn un_ajout_ne_montre_que_ce_qui_est_ajoute() {
    let mut vfs = Vfs::new(CREATED_MS);
    vfs.put("/tmp/a", "é").unwrap();
    let before = vfs.write_state("/tmp/a");
    assert_eq!(vfs.written_since("/tmp/a", before), Some(""));
    vfs.append_as("/tmp/a", "b", &root()).unwrap();
    assert_eq!(vfs.written_since("/tmp/a", before), Some("b"));
    vfs.put("/tmp/a", "éb").unwrap();
    assert_eq!(vfs.written_since("/tmp/a", before), Some("éb"));
}

#[test]
fn seul_un_fichier_ordinaire_a_un_etat() {
    let mut vfs = Vfs::new(CREATED_MS);
    vfs.put("/tmp/a", "x").unwrap();
    vfs.link("a", "/tmp/l").unwrap();
    for path in ["/tmp", "/tmp/l", "/tmp/absent", "/dev/null"] {
        assert_eq!(vfs.write_state(path), None, "{path}");
        assert_eq!(vfs.written_since(path, None), None, "{path}");
    }
    assert_eq!(vfs.written_since("/tmp/a", None), Some("x"));
}

/// Suite d'écritures tirées au sort, comparée à un modèle qui note ce que chaque fichier a reçu depuis le repère.
#[test]
fn l_etat_reste_exact_apres_n_importe_quelle_suite_d_operations() {
    let mut vfs = Vfs::new(CREATED_MS);
    let mut marks = BTreeMap::new();
    let mut written: BTreeMap<&str, String> = BTreeMap::new();
    let mut seed: u32 = 7;
    let mut draw = |bound: u32| {
        seed = seed.wrapping_mul(1_103_515_245).wrapping_add(12_345);
        (seed >> 16) % bound
    };
    for _ in 0..5_000 {
        let path = PATHS[draw(3) as usize];
        let text = ["", "x", "é\n", "🔑"][draw(4) as usize];
        match draw(5) {
            0 => {
                if vfs.put(path, text).is_ok() {
                    written.insert(path, text.to_owned());
                }
            }
            1 | 2 => {
                vfs.append_as(path, text, &root()).unwrap();
                written.entry(path).or_default().push_str(text);
            }
            3 => {
                if vfs.remove(path, &world()).is_ok() {
                    written.remove(path);
                }
            }
            _ => {
                marks.insert(path, vfs.write_state(path));
                if let Some(text) = written.get_mut(path) {
                    text.clear();
                }
            }
        }
        for path in PATHS {
            let before = marks.get(path).copied().flatten();
            let expected = written.get(path).map(String::as_str);
            assert_eq!(vfs.written_since(path, before), expected, "{path}");
        }
    }
}
