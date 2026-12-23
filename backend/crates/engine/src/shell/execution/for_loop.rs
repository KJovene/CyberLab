use super::command_scope::CommandScope;
use super::line::Line;
use super::place::Place;
use super::redirection::Redirected;
use super::stream::Streams;
use crate::shell::SharedText;
use crate::shell::expansion::expand_words;
use crate::shell::session::ShellState;
use crate::shell::stop::Stop;
use crate::shell::syntax::ForLoop;

impl Line<'_> {
    /// Exécute une boucle dans le shell courant : sa variable garde sa dernière valeur. L'entrée standard est pour le
    /// premier tour.
    pub(super) fn run_for(
        &mut self,
        shell: &mut ShellState,
        for_loop: &ForLoop,
        streams: Streams<'_>,
        place: Place<'_>,
    ) -> Result<u8, Stop> {
        self.enter_command(for_loop.line, place)?;
        let mut scope = CommandScope::new(self, shell, place, &streams.stderr);
        let items = match &for_loop.items {
            Some(words) => {
                let words = expand_words(words, &mut scope)?.into_iter();
                words.map(SharedText::from).collect()
            }
            None => place.parameters().positional().to_vec(),
        };
        let Some(redirected) = scope.redirect(&for_loop.redirects, &streams)? else {
            return Ok(1);
        };
        let Redirected {
            stdin,
            stdout,
            stderr,
        } = redirected;
        let mut place = place.in_loop()?;
        if stdin.is_some() {
            place = place.reading_file();
        }
        let mut streams = Streams {
            stdin: stdin.as_deref().unwrap_or(streams.stdin),
            stdout,
            stderr,
        };
        let mut status = 0;
        for item in items {
            self.count_iteration()?;
            let environment = shell.environment_mut(self.context.work)?;
            environment.set(&for_loop.name, item)?;
            status = self.run_list(shell, &for_loop.body, streams.clone(), place)?;
            streams = streams.after_reading();
            self.check_progress()?;
        }
        Ok(status)
    }
}
