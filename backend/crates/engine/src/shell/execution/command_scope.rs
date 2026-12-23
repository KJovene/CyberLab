use std::collections::BTreeSet;

use super::line::Line;
use super::place::Place;
use super::stream::{Capture, Destination, Streams};
use crate::limits::{Interruption, cost};
use crate::shell::SharedText;
use crate::shell::expansion::{
    ExpansionScope, ExpansionWork, Parameters, Production, expand_assignment,
};
use crate::shell::session::{Environment, SavedVariable, ShellState};
use crate::shell::stop::Stop;
use crate::shell::syntax::{Assignment, parse_counting};
use crate::text::without_final_newlines;
use crate::vfs::{Credentials, Vfs};
use crate::world::Pid;

/// Une commande dont les mots, les redirections et les affectations se développent : son shell et sa place dans la ligne.
pub(super) struct CommandScope<'c, 'l> {
    pub(super) line: &'c mut Line<'l>,
    pub(super) shell: &'c mut ShellState,
    pub(super) place: Place<'c>,
    /// Erreurs des `$(…)` : celles de la commande avant ses propres redirections.
    stderr: &'c Destination,
    production: Production,
    /// Code du dernier `$(…)`.
    substitution_status: Option<u8>,
}

/// Travail d'affecter une variable, en caractères ; en plus, de l'exporter le temps d'une commande et de la remettre.
const ASSIGNMENT_COST: u64 = 32;
const SAVING_COST: u64 = 18;
/// Travail de mettre de côté une variable, puis de la remettre.
const SAVED_COST: u64 = 60;

/// Variables à remettre après une commande précédée d'affectations.
#[derive(Default)]
pub(super) struct SavedVariables {
    variables: Vec<SavedVariable>,
    /// Leurs noms : une variable affectée deux fois n'est mise de côté qu'une fois.
    names: BTreeSet<String>,
}

impl<'c, 'l> CommandScope<'c, 'l> {
    pub(super) fn new(
        line: &'c mut Line<'l>,
        shell: &'c mut ShellState,
        place: Place<'c>,
        stderr: &'c Destination,
    ) -> Self {
        Self {
            line,
            shell,
            place,
            stderr,
            production: Production::default(),
            substitution_status: None,
        }
    }

    /// Code d'une commande sans nom (`X=$(false)`) : celui du dernier `$(…)`, sinon 0.
    pub(super) fn status_without_command(&self) -> u8 {
        self.substitution_status.unwrap_or(0)
    }

    pub(super) fn assign(&mut self, assignment: &Assignment) -> Result<(), Stop> {
        let value = expand_assignment(assignment, self)?;
        self.set(assignment, value)
    }

    /// `X=1 commande` : la variable est exportée, le temps de la commande. Son état d'avant est ajouté à `saved`, même si
    /// une affectation suivante échoue.
    pub(super) fn assign_for_command(
        &mut self,
        assignments: &[Assignment],
        saved: &mut SavedVariables,
    ) -> Result<(), Stop> {
        for assignment in assignments {
            let name = &assignment.name;
            // `X=${X:=a} commande` : ce que le développement a affecté reste après la commande.
            let value = expand_assignment(assignment, self)?;
            self.charge(SAVING_COST)?;
            if !saved.names.contains(name) {
                self.charge(SAVED_COST)?;
                saved.names.insert(name.clone());
                saved.variables.push(self.environment_mut()?.save(name)?);
            }
            self.set(assignment, value)?;
            self.environment_mut()?.export(name)?;
        }
        Ok(())
    }

    fn set(&mut self, assignment: &Assignment, value: SharedText) -> Result<(), Stop> {
        let name = &assignment.name;
        self.charge(ASSIGNMENT_COST)?;
        if !assignment.appends {
            return self.set_variable(name, value);
        }
        // Un sous-shell recopie d'abord ce que contient la variable.
        let known = self.variable(name).map_or(0, |known| known.len());
        self.charge(cost::copied(known))?;
        Ok(self.environment_mut()?.append(name, &value)?)
    }

    fn environment_mut(&mut self) -> Result<&mut Environment, Interruption> {
        self.shell.environment_mut(self.line.context.work)
    }
}

impl SavedVariables {
    pub(super) fn restore(self, shell: &mut ShellState) {
        for saved in self.variables {
            shell.restore(saved);
        }
    }
}

impl ExpansionScope for CommandScope<'_, '_> {
    fn variable(&self, name: &str) -> Option<&SharedText> {
        self.shell.environment().get(name)
    }

    fn set_variable(&mut self, name: &str, value: SharedText) -> Result<(), Stop> {
        Ok(self.environment_mut()?.set(name, value)?)
    }

    fn parameters(&self) -> &Parameters {
        self.place.parameters()
    }

    fn last_status(&self) -> u8 {
        self.shell.last_status()
    }

    fn shell_pid(&self) -> Option<Pid> {
        self.shell.pid()
    }

    fn directory(&self) -> &str {
        self.shell.directory()
    }

    fn home(&self) -> &str {
        self.shell.home()
    }

    fn credentials(&self) -> &Credentials {
        self.shell.credentials()
    }

    fn files(&self) -> &Vfs {
        self.line.context.world.host(self.shell.host()).files()
    }

    fn substitute(&mut self, source: &str) -> Result<SharedText, Stop> {
        let place = self.place.in_substitution()?;
        let mut work = 0;
        let script = parse_counting(source, &mut work);
        self.line.expansion_work.reading.add(work)?;
        let script = script?;
        let place = place.nested()?;
        let capture = Capture::default();
        let streams = Streams {
            stdin: "",
            stdout: Destination::Capture(capture.clone()),
            stderr: self.stderr.clone(),
        };
        let mut subshell = self.shell.clone();
        let status = self.line.in_subshell(self.stderr, place, |line| {
            line.run_list(&mut subshell, &script, streams, place)
        })?;
        self.substitution_status = Some(status);
        let output = capture.into_output();
        self.charge(output.cost_of_cutting())?;
        let (mut text, characters) = output.cut();
        let length = without_final_newlines(&text).len();
        let removed = text.len() - length;
        self.charge(cost::searched(removed))?;
        text.truncate(length);
        Ok(SharedText::counted(text, characters - removed as u64))
    }

    fn check_budget(&self) -> Result<(), Stop> {
        Ok(self.line.context.budget.check()?)
    }

    fn charge(&mut self, characters: u64) -> Result<(), Stop> {
        Ok(self.line.context.work.charge_uncounted(characters)?)
    }

    fn work_left(&self) -> u64 {
        self.line.context.work.uncounted_left()
    }

    fn production(&mut self) -> &mut Production {
        &mut self.production
    }

    fn work(&mut self) -> &mut ExpansionWork {
        &mut self.line.expansion_work
    }
}
