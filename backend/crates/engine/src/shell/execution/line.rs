use super::place::Place;
use super::stream::{Destination, Streams};
use crate::commands::LineContext;
use crate::limits::{Interruption, LimitExceeded};
use crate::shell::expansion::{ExpansionWork, Parameters};
use crate::shell::output::{ExecOutput, Screen};
use crate::shell::session::ShellState;
use crate::shell::stop::Stop;
use crate::shell::syntax::{Connector, Script};

/// Tours de boucle de toute une ligne, boucles imbriquées et substitutions comprises.
const MAX_ITERATIONS: u64 = 1000;
const ITERATION_LIMIT: LimitExceeded =
    LimitExceeded::new("nombre d'itérations de boucle", MAX_ITERATIONS);

/// Ligne tapée en cours d'exécution : tout ce que ses commandes partagent.
///
/// Les niveaux où elle descend (tubes, substitutions, boucles, scripts) reçoivent à part leur shell, leurs entrées et
/// sorties, et leur place.
pub(in crate::shell) struct Line<'a> {
    pub(super) context: LineContext<'a>,
    pub(super) screen: Screen,
    pub(super) expansion_work: ExpansionWork,
    iterations: u64,
    /// Commandes exécutées par les scripts.
    pub(super) script_commands: u64,
    /// Commande du jeu, acceptée malgré un journal des événements plein.
    ignores_full_log: bool,
}

impl<'a> Line<'a> {
    pub(in crate::shell) fn new(context: LineContext<'a>, ignores_full_log: bool) -> Self {
        Self {
            context,
            screen: Screen::default(),
            expansion_work: ExpansionWork::default(),
            iterations: 0,
            script_commands: 0,
            ignores_full_log,
        }
    }

    /// Exécute toute la ligne dans `shell`. Ce qui l'arrête au milieu s'affiche après ce qu'elle a déjà montré.
    pub(in crate::shell) fn run(
        mut self,
        script: &Script,
        shell: &mut ShellState,
    ) -> Result<ExecOutput, Interruption> {
        let parameters = Parameters::of_prompt();
        let place = Place::at_prompt(&parameters, script.lone_command().is_some());
        let streams = Streams {
            stdin: "",
            stdout: Destination::Screen,
            stderr: Destination::ScreenErrors,
        };
        let status = match self.run_list(shell, script, streams, place) {
            Ok(status) => status,
            Err(Stop::BudgetExhausted) => return Err(Interruption::Budget),
            Err(stop) => {
                if !matches!(stop, Stop::Exit(_)) {
                    self.screen.print_error(&stop.to_string());
                }
                let status = stop.status();
                shell.set_last_status(status);
                status
            }
        };
        Ok(self.screen.into_output(status))
    }

    /// Exécute une liste et rend son code : `&&` et `||` selon la dernière commande exécutée, `;` toujours. L'entrée
    /// standard est pour la première commande.
    pub(super) fn run_list(
        &mut self,
        shell: &mut ShellState,
        script: &Script,
        mut streams: Streams<'_>,
        place: Place<'_>,
    ) -> Result<u8, Stop> {
        let mut status = 0;
        for item in &script.items {
            let is_skipped = match item.connector {
                Connector::Sequence => false,
                Connector::And => status != 0,
                Connector::Or => status == 0,
            };
            if is_skipped {
                continue;
            }
            status = self.run_pipeline(shell, &item.pipeline, streams.clone(), place)?;
            streams = streams.after_reading();
            shell.set_last_status(status);
        }
        Ok(status)
    }

    /// Exécute `run` dans un sous-shell : `exit` ou un mot impossible à développer n'arrêtent que lui.
    pub(super) fn in_subshell(
        &mut self,
        stderr: &Destination,
        place: Place<'_>,
        run: impl FnOnce(&mut Self) -> Result<u8, Stop>,
    ) -> Result<u8, Stop> {
        match run(self) {
            Err(Stop::Expansion { message, status }) => {
                self.report(&message, stderr, place);
                Ok(status)
            }
            Err(Stop::Exit(status)) => Ok(status),
            other => other,
        }
    }

    /// Entre deux commandes : le rejeu a encore du temps, la ligne du travail, et le journal des événements de la place.
    pub(super) fn check_progress(&mut self) -> Result<(), Stop> {
        self.context.budget.check()?;
        let work = &mut *self.context.work;
        work.share_with_reading(self.expansion_work.reading.share());
        work.check_uncounted()?;
        if self.context.events.is_full() && !self.ignores_full_log {
            return Err(Stop::FullLog);
        }
        Ok(())
    }

    pub(super) fn count_iteration(&mut self) -> Result<(), LimitExceeded> {
        if self.iterations >= MAX_ITERATIONS {
            return Err(ITERATION_LIMIT);
        }
        self.iterations += 1;
        Ok(())
    }
}
