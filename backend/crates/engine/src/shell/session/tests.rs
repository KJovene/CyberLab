use std::collections::BTreeMap;

use super::Environment;
use crate::limits::LimitExceeded;

const MEBIBYTE: usize = 1024 * 1024;
const MAX_SIZE: usize = 16 * MEBIBYTE;

/// Octets réellement gardés par les valeurs de plusieurs shells ouverts à la fois : un texte partagé n'y est qu'une
/// fois.
fn held_by<'e>(environments: impl IntoIterator<Item = &'e Environment>) -> usize {
    let texts = environments
        .into_iter()
        .flat_map(Environment::exported)
        .map(|(_, value)| (value.as_ptr(), value.len()));
    texts.collect::<BTreeMap<_, _>>().values().sum()
}

fn subshell_of(environment: &Environment) -> Result<Environment, LimitExceeded> {
    environment.check_copy()?;
    Ok(environment.clone())
}

fn text(size: usize) -> String {
    "x".repeat(size)
}

fn names(environment: &Environment) -> Vec<&str> {
    let exported = environment.exported().into_iter();
    exported.map(|(name, _)| name).collect()
}

#[test]
fn les_variables_gardent_l_ordre_de_leur_premiere_affectation() {
    let mut environment = Environment::default();
    for name in ["B", "A", "C"] {
        environment.set(name, "1").unwrap();
        environment.export(name).unwrap();
    }
    environment.set("B", "2").unwrap();
    assert_eq!(names(&environment), ["B", "A", "C"]);
    // Retirée puis remise : à la fin.
    environment.unset("A");
    environment.set("A", "3").unwrap();
    environment.export("A").unwrap();
    assert_eq!(names(&environment), ["B", "C", "A"]);
    let sorted: Vec<&str> = environment.exported_names().map(|(n, _)| n).collect();
    assert_eq!(sorted, ["A", "B", "C"]);
}

#[test]
fn un_nom_peut_etre_exporte_sans_valeur() {
    let mut environment = Environment::default();
    environment.export("OLDPWD").unwrap();
    assert_eq!(names(&environment), Vec::<&str>::new());
    let declared: Vec<_> = environment.exported_names().collect();
    assert_eq!(declared, [("OLDPWD", None)]);
    environment.set("OLDPWD", "/tmp").unwrap();
    assert_eq!(names(&environment), ["OLDPWD"]);
}

#[test]
fn une_variable_est_remise_comme_avant_une_commande() {
    let mut environment = Environment::default();
    environment.set("A", "avant").unwrap();
    environment.set("B", "b").unwrap();
    let (a, c) = (
        environment.save("A").unwrap(),
        environment.save("C").unwrap(),
    );
    environment.set("A", "pendant").unwrap();
    environment.export("A").unwrap();
    environment.set("C", "c").unwrap();
    environment.export("C").unwrap();
    environment.restore(a);
    environment.restore(c);
    assert_eq!(environment.get("A").map(|v| &**v), Some("avant"));
    assert_eq!(environment.get("C"), None);
    assert_eq!(names(&environment), Vec::<&str>::new());
}

#[test]
fn les_variables_ont_une_place_bornee() {
    let mut environment = Environment::default();
    let big = "x".repeat(4 * 1024 * 1024);
    for name in ["A", "B", "C"] {
        environment.set(name, big.as_str()).unwrap();
    }
    environment.set("A", big.as_str()).unwrap();
    let message = "bash: (CyberLab) nombre d'octets occupés par les variables limité à 16777216";
    let refused = environment.append("A", &big.as_str().into()).unwrap_err();
    assert_eq!(refused.to_string(), message);
    assert!(environment.set("D", format!("{big}{big}")).is_err());
    environment.unset("B");
    assert!(environment.set("D", big.as_str()).is_ok());
}

/// `export` d'un nom sans valeur : le nom compte aussi, et ne contourne pas la borne.
#[test]
fn un_nom_exporte_sans_valeur_compte_dans_la_place() {
    let mut environment = Environment::default();
    let long = "n".repeat(1024 * 1024);
    let refused = (0..20).find_map(|i| environment.export(&format!("a{i}{long}")).err());
    assert!(refused.is_some(), "la borne arrête les noms démesurés");
    let first = format!("a0{long}");
    environment.unset(&first);
    assert!(
        environment.export(&first).is_ok(),
        "un nom retiré rend sa place"
    );
}

/// `X+=…` complète la valeur sans la recopier quand aucune autre copie du shell ne la voit.
#[test]
fn ajouter_a_une_variable_ne_recopie_pas_sa_valeur() {
    let mut environment = Environment::default();
    let mut big = String::with_capacity(2 * 1024 * 1024);
    big.push_str(&"x".repeat(1024 * 1024));
    environment.set("Y", big).unwrap();
    let address = environment.get("Y").map(|value| value.as_ptr());
    for _ in 0..1000 {
        environment.append("Y", &"a".into()).unwrap();
    }
    assert_eq!(environment.get("Y").map(|value| value.as_ptr()), address);
    let shared = environment;
    let mut environment = subshell_of(&shared).unwrap();
    environment.append("Y", &"b".into()).unwrap();
    assert_eq!(
        shared.get("Y").map(|value| value.len()),
        Some(1024 * 1024 + 1000)
    );
    assert_eq!(
        environment.get("Y").map(|value| value.characters()),
        Some(1024 * 1024 + 1001)
    );
}

/// Un sous-shell en attente garde ses variables : tous ceux qui sont ouverts partagent la même place.
#[test]
fn les_copies_des_sous_shells_imbriques_partagent_la_place() {
    let mut first = Environment::default();
    first.set("X", text(MEBIBYTE)).unwrap();
    first.export("X").unwrap();
    let mut open = vec![first];
    let refused = (0..63).find_map(|_| {
        let mut inner = subshell_of(open.last()?).unwrap();
        let refused = inner.append("X", &"a".into()).err();
        open.push(inner);
        refused
    });
    assert!(
        refused.is_some(),
        "63 valeurs différentes dépassent la place"
    );
    let held = held_by(&open);
    assert!(held > 8 * MEBIBYTE && held <= MAX_SIZE, "{held} octets");
    // Les sous-shells finis rendent leur place.
    open.truncate(1);
    let mut inner = subshell_of(&open[0]).unwrap();
    assert!(inner.set("Y", text(14 * MEBIBYTE)).is_ok());
}

/// Une copie qui ne change rien ne coûte presque rien, même tout au fond.
#[test]
fn une_valeur_partagee_ne_compte_qu_une_fois() {
    let mut environment = Environment::default();
    environment.set("X", text(15 * MEBIBYTE)).unwrap();
    for _ in 0..63 {
        environment = subshell_of(&environment).unwrap();
        environment.set("I", "1").unwrap();
    }
    // La valeur est encore au shell du dessus : l'effacer ici ne la libère pas.
    environment.unset("X");
    assert!(environment.set("Y", text(2 * MEBIBYTE)).is_err());
}

/// Recopier des millions de variables minuscules occupe aussi la mémoire.
#[test]
fn chaque_variable_recopiee_compte_meme_vide() {
    let mut environment = Environment::default();
    for index in 0..40_000 {
        environment.set(&format!("v{index}"), "").unwrap();
    }
    let copies = (0..63).try_fold(environment, |outer, _| subshell_of(&outer));
    assert!(copies.is_err());
}

/// `X=1 commande` : la valeur d'avant attend la fin de la commande. Elle garde sa place, et la remettre ne dépasse rien.
#[test]
fn la_valeur_mise_de_cote_pendant_une_commande_garde_sa_place() {
    let mut environment = Environment::default();
    environment.set("X", text(10 * MEBIBYTE)).unwrap();
    environment.export("X").unwrap();
    let saved = environment.save("X").unwrap();
    environment.set("X", "1").unwrap();
    assert!(environment.set("Y", text(10 * MEBIBYTE)).is_err());
    environment.set("Y", text(5 * MEBIBYTE)).unwrap();
    environment.export("Y").unwrap();
    environment.unset("X");
    environment.restore(saved);
    assert!(held_by([&environment]) <= MAX_SIZE);
    // Remise, elle redevient libérable.
    environment.unset("X");
    assert!(environment.set("Y", text(15 * MEBIBYTE)).is_ok());
}

#[test]
fn la_place_ne_derive_pas_au_fil_des_commandes() {
    let mut environment = Environment::default();
    for _ in 0..200 {
        let (big, new) = (
            environment.save("X").unwrap(),
            environment.save("N").unwrap(),
        );
        environment.set("X", text(MEBIBYTE)).unwrap();
        environment.export("N").unwrap();
        environment.append("X", &"b".into()).unwrap();
        environment.restore(new);
        environment.restore(big);
        environment.set("X", text(MEBIBYTE)).unwrap();
    }
    assert!(environment.set("Y", text(14 * MEBIBYTE)).is_ok());
}
