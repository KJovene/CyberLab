use std::borrow::Cow;

use super::line::Line;
use super::pipe_element::PipeElement;
use super::place::Place;
use super::stream::{Capture, Destination, Streams};
use crate::shell::output::{cost_of_truncation, truncate};
use crate::shell::session::ShellState;
use crate::shell::stop::Stop;
use crate::shell::syntax::{Command, Pipeline};

impl Line<'_> {
    /// Exécute les commandes d'un tube l'une après l'autre : chacune lit tout ce que la précédente a écrit. À plusieurs,
    /// chacune a son sous-shell. Le code est celui de la dernière.
    pub(super) fn run_pipeline(
        &mut self,
        shell: &mut ShellState,
        pipeline: &Pipeline,
        streams: Streams<'_>,
        place: Place<'_>,
    ) -> Result<u8, Stop> {
        if let [command] = pipeline.commands.as_slice() {
            let result = self.run_element(shell, command, streams, place.outside_pipe());
            if let Ok(_) | Err(Stop::Exit(_)) = &result {
                self.check_progress()?;
            }
            return result;
        }
        let last = pipeline.commands.len().saturating_sub(1);
        let mut status = 0;
        let mut input = Cow::Borrowed(streams.stdin);
        for (index, command) in pipeline.commands.iter().enumerate() {
            let capture = Capture::default();
            let element_streams = Streams {
                stdin: &input,
                stdout: if index == last {
                    streams.stdout.clone()
                } else {
                    Destination::Capture(capture.clone())
                },
                stderr: streams.stderr.clone(),
            };
            let mut subshell = shell.clone();
            let place = place.in_pipe(PipeElement::new(&pipeline.commands, index), index == 0);
            status = self.in_subshell(&streams.stderr, place, |line| {
                line.run_element(&mut subshell, command, element_streams, place)
            })?;
            let output = capture.into_text();
            self.context
                .work
                .note_uncounted(cost_of_truncation(&output));
            input = Cow::Owned(truncate(output));
            self.check_progress()?;
        }
        Ok(status)
    }

    fn run_element(
        &mut self,
        shell: &mut ShellState,
        command: &Command,
        streams: Streams<'_>,
        place: Place<'_>,
    ) -> Result<u8, Stop> {
        match command {
            Command::Simple(command) => self.run_command(shell, command, streams, place),
            Command::For(for_loop) => self.run_for(shell, for_loop, streams, place),
        }
    }
}
