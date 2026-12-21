use cyberlab_engine::game::{MissionRun, Phase};
use cyberlab_engine::mission::Mission;

use super::MISSION;

const START_MS: i64 = 1_796_736_720_000;

/// Le dernier indice de chaque objectif donne la ligne exacte : les suivre suffit pour réussir.
#[test]
fn le_dernier_indice_de_chaque_objectif_le_remplit() {
    let mut run = MissionRun::new(&MISSION, START_MS).unwrap();
    for (position, objective) in MISSION.objectives().iter().enumerate() {
        let [_, _, exact] = objective.hints();
        let line = exact.strip_prefix("Tape exactement : ").unwrap();
        assert_eq!(run.execute(line).unwrap().exit_code(), 0, "{line}");
        let state = run.state();
        assert_eq!(state.done as usize, position + 1, "{line}");
    }
    let state = run.state();
    assert_eq!((state.phase, state.xp), (Phase::Captured, 100));
    assert_eq!(state.paths, ["commentaire-html"]);
}

#[test]
fn le_compte_de_test_est_visible_dans_la_page_d_accueil() {
    let mut run = MissionRun::new(&MISSION, START_MS).unwrap();
    let page = run.execute("curl http://web01.studiopixel.local/").unwrap();
    assert!(
        page.stdout()
            .contains("compte de test : webadmin / Pixel2024!")
    );
}

#[test]
fn deux_parties_ont_des_mondes_independants() {
    let mut first = MissionRun::new(&MISSION, START_MS).unwrap();
    let second = MissionRun::new(&MISSION, START_MS).unwrap();
    first.execute("cat mission.txt").unwrap();
    assert_eq!((first.state().done, second.state().done), (1, 0));
}
