use super::Environment;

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
    let (a, c) = (environment.variable("A"), environment.variable("C"));
    environment.set("A", "pendant").unwrap();
    environment.export("A").unwrap();
    environment.set("C", "c").unwrap();
    environment.export("C").unwrap();
    environment.restore("A", a);
    environment.restore("C", c);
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
    let refused = environment.append("A", &big).unwrap_err();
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
        environment.append("Y", "a").unwrap();
    }
    assert_eq!(environment.get("Y").map(|value| value.as_ptr()), address);
    let shared = environment.clone();
    environment.append("Y", "b").unwrap();
    assert_eq!(
        shared.get("Y").map(|value| value.len()),
        Some(1024 * 1024 + 1000)
    );
    assert_eq!(
        environment.get("Y").map(|value| value.characters()),
        Some(1024 * 1024 + 1001)
    );
}
