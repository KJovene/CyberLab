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
        environment.export(name);
    }
    environment.set("B", "2").unwrap();
    assert_eq!(names(&environment), ["B", "A", "C"]);
    // Retirée puis remise : à la fin.
    environment.unset("A");
    environment.set("A", "3").unwrap();
    environment.export("A");
    assert_eq!(names(&environment), ["B", "C", "A"]);
    let sorted: Vec<&str> = environment.exported_names().map(|(n, _)| n).collect();
    assert_eq!(sorted, ["A", "B", "C"]);
}

#[test]
fn un_nom_peut_etre_exporte_sans_valeur() {
    let mut environment = Environment::default();
    environment.export("OLDPWD");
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
    environment.export("A");
    environment.set("C", "c").unwrap();
    environment.export("C");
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
