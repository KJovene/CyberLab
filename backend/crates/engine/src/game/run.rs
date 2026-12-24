use serde::Serialize;
use thiserror::Error;

use super::action_limits::MAX_CONTENT_BYTES;
use super::journal::Journal;
use super::line_start::LineStart;
use super::player_files::ScriptFolder;
use super::{
    CapturedRun, FileWriteOutcome, PathLanguage, RunAction, SavedAction, ScoringRules, Transcript,
    TranscriptEntry,
};
use crate::clock::SimClock;
use crate::commands::CommandRegistry;
use crate::events::{EventLog, GameEvent};
use crate::limits::{Budget, Interruption, Unlimited};
use crate::mission::{Game, Hint, Mission, ObjectiveState, ObjectiveTracker, has_captured_flag};
use crate::shell::{ExecOutput, Input, Session, Shell};
use crate::text::is_blank;
use crate::world::{World, WorldError};

/// Partie en cours : fait passer chaque action du joueur par l'horloge, le terminal et le journal.
pub struct MissionRun {
    game: Game,
    objectives: ObjectiveTracker,
    scoring: ScoringRules,
    world: World,
    events: EventLog,
    shell: Shell,
    session: Session,
    journal: Journal,
    transcript: Transcript,
}

/// Partie impossible à rejouer jusqu'au bout.
#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum ReplayError {
    #[error(transparent)]
    Interrupted(#[from] Interruption),
    #[error("Monde impossible à construire : {0}")]
    World(#[from] WorldError),
}

/// Avancement de la partie.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct RunState {
    pub phase: Phase,
    /// Objectifs remplis, sur `total`.
    pub done: u32,
    pub total: u32,
    pub objectives: Vec<ObjectiveState>,
    /// Chemins vers le flag déjà suivis.
    pub paths: Vec<&'static str>,
    pub hints_used: u32,
    /// XP de cette partie seule ; 0 tant que le flag n'est pas validé.
    pub xp: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "lowercase")]
pub enum Phase {
    Attack,
    /// Le flag est validé.
    Captured,
}

impl MissionRun {
    /// Partie neuve, commencée à `started_at_ms` (millisecondes depuis 1970).
    pub fn new(mission: &'static dyn Mission, started_at_ms: i64) -> Result<Self, WorldError> {
        let registry = CommandRegistry::with_defaults();
        Self::open(mission, started_at_ms, Transcript::recording(), registry)
    }

    /// Rejoue un journal. Les actions inconnues, mal formées ou pas encore portées restent à leur place, sans effet ; une
    /// écriture de fichier refusée le quitte.
    pub fn restore(
        mission: &'static dyn Mission,
        started_at_ms: i64,
        actions: impl IntoIterator<Item = SavedAction>,
        transcript: Transcript,
        budget: &dyn Budget,
    ) -> Result<Self, ReplayError> {
        let registry = CommandRegistry::with_defaults();
        let mut run = Self::open(mission, started_at_ms, transcript, registry)?;
        run.replay(actions, budget)?;
        Ok(run)
    }

    /// Partie neuve où le joueur dispose des commandes de `registry`.
    pub(super) fn open(
        mission: &'static dyn Mission,
        started_at_ms: i64,
        transcript: Transcript,
        registry: CommandRegistry,
    ) -> Result<Self, WorldError> {
        let mut world = mission.create_world(SimClock::new(started_at_ms))?;
        Ok(Self {
            game: Game::new(mission),
            objectives: ObjectiveTracker::new(mission),
            scoring: ScoringRules::of(mission),
            shell: Shell::new(registry),
            session: Session::of_player(&mut world),
            world,
            events: EventLog::default(),
            journal: Journal::default(),
            transcript,
        })
    }

    /// Exécute une ligne tapée. Une ligne blanche ne compte pas comme une action, sauf si un programme l'attend : c'est
    /// alors un mot de passe vide.
    ///
    /// Sans budget, aucune interruption n'est attendue : voir [`MissionRun::execute_or_cancel`] pour en donner un.
    pub fn execute(&mut self, line: &str) -> Result<ExecOutput, Interruption> {
        self.execute_within(Input::Typed(line), &Unlimited)
    }

    /// Comme [`MissionRun::execute`], mais la ligne est annulée si `budget` s'épuise : la partie est exactement celle
    /// d'avant, sans cette action ni sa trace à l'écran, et la sortie n'est que le message `notice`.
    pub fn execute_or_cancel(
        &mut self,
        line: &str,
        budget: &dyn Budget,
        notice: &str,
    ) -> Result<ExecOutput, Interruption> {
        let start = LineStart::of(&self.world, &self.session, &self.events);
        let executed = self.execute_within(Input::Typed(line), budget);
        if executed != Err(Interruption::Budget) {
            return executed;
        }
        start.give_back(&mut self.world, &mut self.session, &mut self.events);
        let output = ExecOutput::cancelled(notice.to_owned());
        Ok(output.before_masked_input(self.is_input_masked()))
    }

    /// Une interruption n'écrit rien au journal ni dans la transcription, mais le monde a pu changer.
    fn execute_within(
        &mut self,
        input: Input<'_>,
        budget: &dyn Budget,
    ) -> Result<ExecOutput, Interruption> {
        let (Input::Typed(typed) | Input::Replayed(typed)) = input;
        if is_blank(typed) && !self.session.is_program_open() {
            self.check_watches(budget)?;
            return Ok(ExecOutput::empty());
        }
        self.start_action();
        let prompt = self.prompt();
        // Un mot de passe n'est gardé que dans le journal, qui doit pouvoir être rejoué.
        let shown = if self.is_input_masked() { "" } else { typed };
        let executed = self.shell.execute(
            input,
            &mut self.session,
            &mut self.world,
            &mut self.events,
            &self.game,
            budget,
        )?;
        self.check_watches(budget)?;
        self.transcript.record(prompt, shown, &executed.output);
        if let Some(line) = executed.line {
            self.journal
                .append(SavedAction::Known(RunAction::Cmd { line }));
        }
        Ok(executed.output)
    }

    /// Ctrl+C : arrête le programme qui lit les lignes (`su` qui attend un mot de passe). Sans programme, rien ne se passe
    /// et rien n'est noté.
    pub fn interrupt(&mut self) -> ExecOutput {
        if !self.session.is_program_open() {
            return ExecOutput::empty();
        }
        self.start_action();
        let prompt = self.prompt();
        self.session.interrupt();
        let output = ExecOutput::interrupted().before_masked_input(self.is_input_masked());
        self.transcript.record(prompt, "^C", &output);
        self.journal
            .append(SavedAction::Known(RunAction::Interrupt));
        output
    }

    /// Lignes exécutées par le shell, de la plus ancienne à la plus récente : ce que rappelle la flèche du haut. Une
    /// saisie lue par un programme, comme un mot de passe, n'y est pas.
    pub fn history(&self) -> &[String] {
        self.session.history().entries()
    }

    /// Teste, à la fin de chaque ligne même refusée, les fichiers surveillés qui ont changé.
    fn check_watches(&mut self, budget: &dyn Budget) -> Result<(), Interruption> {
        for event in self.world.check_watches(budget)? {
            self.events.emit(event);
        }
        Ok(())
    }

    /// Bouton « Indice ». `None`, sans rien noter, si tous les objectifs sont remplis.
    pub fn request_hint(&mut self) -> Option<Hint> {
        self.start_action();
        let hint = self.game.request_hint(&mut self.events)?;
        self.journal.append(SavedAction::Known(RunAction::Hint));
        Some(hint)
    }

    /// Contenu de `~/scripts/PATH` sur la machine du joueur ; `None` s'il est absent ou illisible.
    pub fn script_file(&self, path: &str) -> Option<&str> {
        let files = self.world.host(self.world.attacker()).files();
        self.script_folder().read(path, files)
    }

    /// Écrit un script bash dans `~/scripts` sur la machine du joueur : `path` est relatif à ce dossier.
    pub fn write_file(&mut self, path: &str, content: &str) -> FileWriteOutcome {
        if let Err(refusal) = check_write(path, content) {
            return refusal;
        }
        if self.script_file(path) == Some(content) {
            return FileWriteOutcome::Unchanged;
        }
        self.deposit(path, content, true)
    }

    /// Écrit un script déjà vérifié et le note au journal. En jeu, deux écritures de suite du même fichier n'en font
    /// qu'une ; au rejeu, chacune est appliquée, même sans changement : l'heure des actions suivantes en dépend.
    fn deposit(&mut self, path: &str, content: &str, merges: bool) -> FileWriteOutcome {
        let action = RunAction::FileWrite {
            path: path.to_owned(),
            content: content.to_owned(),
        };
        let Some(entry) = self.journal.room_for(&action, merges) else {
            return FileWriteOutcome::full_journal();
        };
        if entry.replaces_last {
            let step = self.journal.last_clock_step();
            self.world.clock_mut().rewind(step);
        } else {
            self.start_action();
        }
        let now_ms = self.world.clock().now_ms();
        let login = self.session.login();
        let folder = ScriptFolder::new(login.home(), login.credentials());
        let host = self.world.host_mut(self.world.attacker());
        let deposit = folder.write(path, content, host.files_mut(), now_ms);
        if !entry.replaces_last {
            for event in deposit.events(host.ip()) {
                self.events.emit(event);
            }
        }
        if deposit.has_changed() {
            self.journal.write(action, entry);
        }
        deposit.outcome(path)
    }

    fn script_folder(&self) -> ScriptFolder<'_> {
        let login = self.session.login();
        ScriptFolder::new(login.home(), login.credentials())
    }

    /// Invite du terminal.
    pub fn prompt(&self) -> String {
        self.session.prompt(&self.world)
    }

    /// La prochaine ligne est un mot de passe : l'interface ne l'affiche pas. À relire après chaque action et après une
    /// reprise, car une ligne refusée ou une partie rechargée ne le redit pas dans sa sortie.
    pub fn is_input_masked(&self) -> bool {
        self.session.is_input_masked()
    }

    pub fn state(&self) -> RunState {
        let events = self.events.all();
        let objectives = self.objectives.states(events);
        let paths = self.objectives.paths_found(events);
        let hints_used = self.objectives.hints_used(events);
        let is_captured = has_captured_flag(events);
        RunState {
            phase: if is_captured {
                Phase::Captured
            } else {
                Phase::Attack
            },
            done: objectives.iter().filter(|objective| objective.done).count() as u32,
            total: objectives.len() as u32,
            xp: self
                .captured_run()
                .map_or(0, |run| self.scoring.xp(&self.scoring.merge(None, &run))),
            objectives,
            paths,
            hints_used,
        }
    }

    /// Ce que la partie rapporte à la progression ; `None` tant que le flag n'est pas validé.
    pub fn captured_run(&self) -> Option<CapturedRun> {
        let events = self.events.all();
        has_captured_flag(events).then(|| {
            let paths = self.objectives.paths_found(events).into_iter();
            let paths = paths.map(str::to_owned).collect();
            CapturedRun::new(self.objectives.hints_used(events), paths, None)
        })
    }

    /// Journal à sauvegarder.
    pub fn actions(&self) -> &[SavedAction] {
        self.journal.actions()
    }

    pub fn events(&self) -> &[GameEvent] {
        self.events.all()
    }

    /// Tout ce que la session et le journal des événements gardent sans le montrer, écrit pour être comparé.
    #[cfg(test)]
    pub(super) fn hidden_state(&self) -> String {
        let session = self.session.before_line().picture();
        format!("{session} {:?}", self.events.mark())
    }

    /// Monde de la partie, pour le voir sans le changer.
    pub fn world(&self) -> &World {
        &self.world
    }

    /// Lignes tapées et leurs sorties, vides si elles ne sont pas gardées.
    pub fn transcript(&self) -> &[TranscriptEntry] {
        self.transcript.entries()
    }

    /// Rejoue des actions à la suite. Une interruption laisse la partie au milieu d'une action.
    pub(super) fn replay(
        &mut self,
        actions: impl IntoIterator<Item = SavedAction>,
        budget: &dyn Budget,
    ) -> Result<(), Interruption> {
        for action in actions {
            budget.check()?;
            match action {
                SavedAction::Known(RunAction::Cmd { line }) => {
                    self.execute_within(Input::Replayed(&line), budget)?;
                }
                SavedAction::Known(RunAction::Hint) => {
                    self.request_hint();
                }
                // Sans programme à arrêter, elle quitte le journal.
                SavedAction::Known(RunAction::Interrupt) => {
                    self.interrupt();
                }
                // Refusée, elle quitte le journal.
                SavedAction::Known(RunAction::FileWrite { path, content }) => {
                    if check_write(&path, &content).is_ok() {
                        self.deposit(&path, &content, false);
                    }
                }
                other => self.journal.append(other),
            }
        }
        Ok(())
    }

    /// Place l'horloge à l'heure de l'action qui commence.
    fn start_action(&mut self) {
        let step = self.journal.next_clock_step();
        self.world.clock_mut().rewind(step);
    }
}

/// Refus d'une écriture dont le nom ou la taille ne convient pas.
fn check_write(path: &str, content: &str) -> Result<(), FileWriteOutcome> {
    if PathLanguage::of(path) != Some(PathLanguage::Bash) {
        return Err(FileWriteOutcome::invalid_path());
    }
    if content.len() > MAX_CONTENT_BYTES {
        return Err(FileWriteOutcome::too_large());
    }
    Ok(())
}
