use super::*;

fn work() -> LineWork {
    LineWork::new(&EventLog::default())
}

/// Ce que la référence ne compte pas a sa propre limite : une ligne ordinaire s'arrête au même endroit qu'elle.
#[test]
fn le_travail_non_compte_n_avance_pas_la_limite_de_la_reference() {
    let mut work = work();
    work.charge_uncounted(MAX_UNCOUNTED_WORK - 1).unwrap();
    work.charge_uncounted(1).unwrap();
    assert_eq!(work.left, MAX_LINE_WORK);
    assert_eq!(work.charge_uncounted(1), Err(Interruption::WorkExhausted));
}

/// Une ligne qui a épuisé son travail continue : la commande suivante ne s'arrête que si elle en dépense, comme dans la
/// référence.
#[test]
fn une_ligne_epuisee_peut_encore_faire_un_travail_non_compte() {
    let mut work = work();
    work.charge(MAX_LINE_WORK as u64 + 1);
    assert_eq!(work.charge_uncounted(1), Ok(()));
}

/// Lire des scripts et faire un travail non compté : chaque budget seul va jusqu'à sa limite, les deux ensemble non.
#[test]
fn la_lecture_et_le_travail_non_compte_partagent_une_limite() {
    let whole = share_of(4, 4);
    for (reading, uncounted, is_allowed) in [
        (whole, 0, true),
        (0, MAX_UNCOUNTED_WORK, true),
        (whole, MAX_UNCOUNTED_WORK / 4, true),
        (whole, MAX_UNCOUNTED_WORK / 2, false),
        (whole / 2, MAX_UNCOUNTED_WORK, false),
    ] {
        let mut work = work();
        work.note_uncounted(uncounted);
        assert_eq!(
            work.check_with(reading).is_ok(),
            is_allowed,
            "{reading} et {uncounted}"
        );
    }
}
