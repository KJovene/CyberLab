/// Ce qu'une commande affiche, et son code de sortie.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CommandResult {
    stdout: String,
    stderr: String,
    exit_code: u8,
    clears_screen: bool,
}

impl CommandResult {
    pub fn new(stdout: impl Into<String>, stderr: impl Into<String>, exit_code: u8) -> Self {
        Self {
            stdout: stdout.into(),
            stderr: stderr.into(),
            exit_code,
            clears_screen: false,
        }
    }

    pub fn success(stdout: impl Into<String>) -> Self {
        Self::new(stdout, "", 0)
    }

    pub fn failure(stderr: impl Into<String>, exit_code: u8) -> Self {
        Self::new("", stderr, exit_code)
    }

    /// Efface l'écran si la sortie y va ; sinon, `stdout` est écrit tel quel.
    pub(super) fn clearing_screen(self) -> Self {
        Self {
            clears_screen: true,
            ..self
        }
    }

    pub(crate) fn clears_screen(&self) -> bool {
        self.clears_screen
    }

    pub fn stdout(&self) -> &str {
        &self.stdout
    }

    pub fn stderr(&self) -> &str {
        &self.stderr
    }

    pub fn exit_code(&self) -> u8 {
        self.exit_code
    }

    /// Résultat d'une commande qui a traité chaque argument : ses messages, et le code 1 s'il y en a.
    pub(super) fn from_errors(errors: &[String]) -> Self {
        Self::failure(errors.join("\n"), u8::from(!errors.is_empty()))
    }

    /// Refus d'une commande qui reçoit plus de fichiers ou de noms qu'elle n'en accepte.
    pub(super) fn too_many_arguments(command: &str) -> Self {
        let message = format!("bash: /usr/bin/{command}: Argument list too long");
        Self::failure(message, 126)
    }

    /// Refus d'une option que CyberLab ne simule pas.
    pub(super) fn unsupported_option(command: &str, option: &str) -> Self {
        let message = format!(
            "{command}: option '{option}' non simulée dans CyberLab. Tape « man {command} » pour les options disponibles."
        );
        Self::failure(message, 2)
    }
}
