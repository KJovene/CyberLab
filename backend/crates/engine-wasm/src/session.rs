use cyberlab_engine::game::{MissionRun, ReplayError, SavedAction, Transcript};
use cyberlab_engine::limits::Unlimited;
use cyberlab_engine::mission::Mission;
use js_sys::Date;
use wasm_bindgen::prelude::{JsError, JsValue, wasm_bindgen};

use crate::deadline::{Deadline, NOTICE};
use crate::error::FacadeError;
use crate::json::{from_js, to_js};

/// Types écrits par `scripts/generate-types.sh`, vus depuis le dossier où `scripts/build-wasm.sh` met le module.
#[wasm_bindgen(typescript_custom_section)]
const TYPES: &str = r#"import type { ExecOutput, FileWriteOutcome, Hint, RunState, SavedAction, TranscriptEntry } from "../../domain/generated";"#;

/// Partie en cours.
///
/// `create` et `restore` lèvent une `Error` au message lisible si la partie ne peut pas s'ouvrir. Toute exception
/// d'une autre méthode est un arrêt du moteur : aucune partie du module ne répond plus. Appelle alors
/// `__wbg_reset_state()`, qui repart d'une instance neuve, puis `restore` avec le dernier journal connu.
#[wasm_bindgen]
pub struct GameSession {
    run: MissionRun,
}

#[wasm_bindgen]
impl GameSession {
    /// Partie neuve ; `startedAt` : date écrite par `Date.toISOString()`.
    pub fn create(
        #[wasm_bindgen(js_name = "missionId")] mission_id: &str,
        #[wasm_bindgen(js_name = "startedAt")] started_at: &str,
    ) -> Result<Self, JsError> {
        let run = MissionRun::new(mission(mission_id)?, milliseconds(started_at)?)
            .map_err(ReplayError::from)?;
        Ok(Self { run })
    }

    /// Partie reprise : rejoue son journal.
    pub fn restore(
        #[wasm_bindgen(js_name = "missionId")] mission_id: &str,
        #[wasm_bindgen(js_name = "startedAt")] started_at: &str,
        #[wasm_bindgen(unchecked_param_type = "readonly SavedAction[]")] actions: &JsValue,
    ) -> Result<Self, JsError> {
        let mission = mission(mission_id)?;
        let started_at_ms = milliseconds(started_at)?;
        let actions: Vec<SavedAction> = from_js(actions).ok_or(FacadeError::UnreadableActions)?;
        let transcript = Transcript::recording();
        let run = MissionRun::restore(mission, started_at_ms, actions, transcript, &Unlimited)?;
        Ok(Self { run })
    }

    /// Exécute une ligne tapée au terminal. Au bout de 3 secondes, elle est annulée : la partie est exactement celle
    /// d'avant, son journal et ses lignes affichées aussi, et la sortie le dit dans `stderr`.
    #[wasm_bindgen(unchecked_return_type = "ExecOutput")]
    pub fn execute(&mut self, line: &str) -> Result<JsValue, JsError> {
        let deadline = Deadline::of_a_line();
        let output = self.run.execute_or_cancel(line, &deadline, NOTICE)?;
        Ok(to_js(&output)?)
    }

    /// Ctrl+C : arrête le programme qui lit les lignes, code 130. Sans programme, la sortie est vide, son code est 0 et
    /// rien n'est noté.
    #[wasm_bindgen(unchecked_return_type = "ExecOutput")]
    pub fn interrupt(&mut self) -> Result<JsValue, JsError> {
        Ok(to_js(&self.run.interrupt())?)
    }

    /// Indice suivant ; `null` si tous les objectifs sont remplis.
    #[wasm_bindgen(js_name = "requestHint", unchecked_return_type = "Hint | null")]
    pub fn request_hint(&mut self) -> Result<JsValue, JsError> {
        Ok(to_js(&self.run.request_hint())?)
    }

    /// Invite du terminal.
    pub fn prompt(&self) -> String {
        self.run.prompt()
    }

    /// La prochaine ligne est un mot de passe, à ne pas afficher. À relire après chaque action et après une reprise :
    /// `masked` n'est que dans la sortie d'une ligne.
    #[wasm_bindgen(js_name = "isInputMasked")]
    pub fn is_input_masked(&self) -> bool {
        self.run.is_input_masked()
    }

    /// Lignes que rappelle la flèche du haut, la plus récente en dernier. Un mot de passe tapé n'y est jamais.
    pub fn history(&self) -> Vec<String> {
        self.run.history().to_vec()
    }

    /// Écrit un script bash dans `~/scripts` du joueur, même depuis le shell d'un autre utilisateur.
    #[wasm_bindgen(js_name = "writeFile", unchecked_return_type = "FileWriteOutcome")]
    pub fn write_file(&mut self, path: &str, content: &str) -> Result<JsValue, JsError> {
        Ok(to_js(&self.run.write_file(path, content))?)
    }

    /// Contenu d'un script de `~/scripts` du joueur ; `undefined` s'il est absent ou illisible.
    #[wasm_bindgen(js_name = "scriptFile")]
    pub fn script_file(&self, path: &str) -> Option<String> {
        self.run.script_file(path).map(str::to_owned)
    }

    /// Avancement de la partie.
    #[wasm_bindgen(unchecked_return_type = "RunState")]
    pub fn state(&self) -> Result<JsValue, JsError> {
        Ok(to_js(&self.run.state())?)
    }

    /// Journal à sauvegarder.
    #[wasm_bindgen(unchecked_return_type = "SavedAction[]")]
    pub fn actions(&self) -> Result<JsValue, JsError> {
        Ok(to_js(self.run.actions())?)
    }

    /// Lignes tapées et leurs sorties.
    #[wasm_bindgen(unchecked_return_type = "TranscriptEntry[]")]
    pub fn transcript(&self) -> Result<JsValue, JsError> {
        Ok(to_js(self.run.transcript())?)
    }
}

#[cfg(feature = "test-hooks")]
impl GameSession {
    pub(crate) fn run(&self) -> &MissionRun {
        &self.run
    }
}

fn mission(id: &str) -> Result<&'static dyn Mission, FacadeError> {
    let mission = cyberlab_missions::registry().get(id);
    #[cfg(feature = "test-hooks")]
    let mission = mission.or_else(|| crate::test_hooks::test_mission(id));
    mission.ok_or_else(|| FacadeError::UnknownMission(id.to_owned()))
}

/// Millisecondes depuis 1970. Seule la forme qu'écrit `Date.toISOString()` est lue : `Date.parse` accepte aussi des
/// dates sans fuseau, dont l'heure changerait d'un navigateur à l'autre.
fn milliseconds(date: &str) -> Result<i64, FacadeError> {
    let ms = Date::parse(date);
    if ms.is_nan() || Date::new(&ms.into()).to_iso_string() != *date {
        return Err(FacadeError::InvalidStart(date.to_owned()));
    }
    Ok(ms as i64)
}
