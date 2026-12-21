use serde::Serialize;
use thiserror::Error;

use super::journal::Journal;
use super::{
    Budget, CapturedRun, RunAction, SavedAction, ScoringRules, Transcript, TranscriptEntry,
};
use crate::clock::SimClock;
use crate::events::{EventLog, GameEvent};
use crate::mission::{Game, Hint, Mission, ObjectiveState, ObjectiveTracker, has_captured_flag};
use crate::shell::{ExecOutput, Shell};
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
    journal: Journal,
    transcript: Transcript,
}

/// Rejeu interrompu.
#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum ReplayError {
    #[error("Budget de rejeu dépassé.")]
    Budget,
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
        Self::with_transcript(mission, started_at_ms, Transcript::recording())
    }

    /// Rejoue un journal. Les actions inconnues, mal formées ou pas encore portées restent à leur place, sans
    /// effet.
    pub fn restore(
        mission: &'static dyn Mission,
        started_at_ms: i64,
        actions: impl IntoIterator<Item = SavedAction>,
        transcript: Transcript,
        budget: &dyn Budget,
    ) -> Result<Self, ReplayError> {
        let mut run = Self::with_transcript(mission, started_at_ms, transcript)?;
        for action in actions {
            if budget.exhausted() {
                return Err(ReplayError::Budget);
            }
            run.replay(action);
        }
        Ok(run)
    }

    fn with_transcript(
        mission: &'static dyn Mission,
        started_at_ms: i64,
        transcript: Transcript,
    ) -> Result<Self, WorldError> {
        let world = mission.create_world(SimClock::new(started_at_ms))?;
        Ok(Self {
            game: Game::new(mission),
            objectives: ObjectiveTracker::new(mission),
            scoring: ScoringRules::of(mission),
            shell: Shell::for_player(&world),
            world,
            events: EventLog::default(),
            journal: Journal::default(),
            transcript,
        })
    }

    /// Exécute une ligne tapée. Une ligne blanche ne compte pas comme une action.
    pub fn execute(&mut self, line: &str) -> ExecOutput {
        if is_blank(line) {
            return ExecOutput::empty();
        }
        self.start_action();
        let prompt = self.prompt();
        let output = self
            .shell
            .execute(line, &mut self.world, &mut self.events, &self.game);
        self.transcript.record(prompt, line, &output);
        let line = line.to_owned();
        self.journal
            .append(SavedAction::Known(RunAction::Cmd { line }));
        output
    }

    /// Bouton « Indice ». `None`, sans rien noter, si tous les objectifs sont remplis.
    pub fn request_hint(&mut self) -> Option<Hint> {
        self.start_action();
        let hint = self.game.request_hint(&mut self.events)?;
        self.journal.append(SavedAction::Known(RunAction::Hint));
        Some(hint)
    }

    /// Invite du terminal.
    pub fn prompt(&self) -> String {
        self.shell.prompt(&self.world)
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

    /// Lignes tapées et leurs sorties, vides si elles ne sont pas gardées.
    pub fn transcript(&self) -> &[TranscriptEntry] {
        self.transcript.entries()
    }

    fn replay(&mut self, action: SavedAction) {
        match action {
            SavedAction::Known(RunAction::Cmd { line }) => {
                self.execute(&line);
            }
            SavedAction::Known(RunAction::Hint) => {
                self.request_hint();
            }
            other => self.journal.append(other),
        }
    }

    /// Place l'horloge à l'heure de l'action qui commence.
    fn start_action(&mut self) {
        let step = self.journal.next_clock_step();
        self.world.clock_mut().rewind(step);
    }
}
