use super::super::{CommandContext, CommandResult};
use super::ruling::Ruling;
use crate::limits::Interruption;
use crate::shell::{Mode, Reply};

const TRIES: u32 = 3;

/// Attend le mot de passe de l'utilisateur qui a lancé `sudo`, avant de faire ce que les règles permettent.
#[derive(Clone)]
pub(super) struct PasswordPrompt {
    ruling: Ruling,
    user: String,
    failures: u32,
}

impl PasswordPrompt {
    pub(super) fn new(ruling: Ruling, context: &CommandContext<'_>) -> Self {
        Self {
            ruling,
            user: context.credentials().user().to_owned(),
            failures: 0,
        }
    }
}

impl Mode for PasswordPrompt {
    fn prompt(&self) -> String {
        format!("[sudo] password for {}: ", self.user)
    }

    fn is_masked(&self) -> bool {
        true
    }

    fn copy(&self) -> Box<dyn Mode> {
        Box::new(self.clone())
    }

    fn handle(
        mut self: Box<Self>,
        line: &str,
        context: &mut CommandContext<'_>,
    ) -> Result<Reply, Interruption> {
        if context.host().password_of(&self.user) != Some(line) {
            self.failures += 1;
            if self.failures < TRIES {
                let answer = CommandResult::failure("Sorry, try again.", 0);
                return Ok(Reply::Waiting(answer, self));
            }
            let message = format!("sudo: {TRIES} incorrect password attempts");
            return Ok(Reply::Finished(CommandResult::failure(message, 1)));
        }
        if self.ruling.has_rules {
            let (uid, now_ms) = (context.credentials().uid(), context.now_ms());
            context.authentications().renew(uid, now_ms);
        }
        self.ruling.carry_out(context).map(Reply::Finished)
    }
}
