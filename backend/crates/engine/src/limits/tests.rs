use super::*;

fn work() -> LineWork {
    LineWork::new(&EventLog::default())
}

/// Un travail que la référence ne compte pas n'avance pas sa limite tant qu'il reste ordinaire.
#[test]
fn les_petits_travaux_ne_coutent_rien_jusqu_a_leur_maximum() {
    let mut work = work();
    let small = UNCOUNTED_SLICE - 1;
    for _ in 0..MAX_SMALL_WORK / small {
        work.charge_uncounted(small).unwrap();
    }
    assert_eq!(work.left, MAX_LINE_WORK);
    assert_eq!(
        work.charge_uncounted(small),
        Err(Interruption::WorkExhausted)
    );
}

#[test]
fn les_grands_travaux_sont_comptes_par_tranches_entieres() {
    let mut work = work();
    let slice = i64::try_from(UNCOUNTED_SLICE / CHARACTERS_PER_UNIT).unwrap();
    work.charge_uncounted(3 * UNCOUNTED_SLICE - 1).unwrap();
    assert_eq!(work.left, MAX_LINE_WORK - 2 * slice);
    let too_long = MAX_LINE_WORK as u64 * CHARACTERS_PER_UNIT;
    assert_eq!(
        work.charge_uncounted(too_long),
        Err(Interruption::WorkExhausted)
    );
}
