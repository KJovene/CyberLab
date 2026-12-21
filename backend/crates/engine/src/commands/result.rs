/// Ce qu'une commande affiche, et son code de sortie.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CommandResult {
    stdout: String,
    stderr: String,
    exit_code: u8,
}

impl CommandResult {
    pub fn new(stdout: impl Into<String>, stderr: impl Into<String>, exit_code: u8) -> Self {
        Self {
            stdout: stdout.into(),
            stderr: stderr.into(),
            exit_code,
        }
    }

    pub fn success(stdout: impl Into<String>) -> Self {
        Self::new(stdout, "", 0)
    }

    pub fn failure(stderr: impl Into<String>, exit_code: u8) -> Self {
        Self::new("", stderr, exit_code)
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

    /// Refus d'une option que CyberLab ne simule pas.
    pub(super) fn unsupported_option(command: &str, option: &str) -> Self {
        let message = format!(
            "{command}: option '{option}' non simulée dans CyberLab. Tape « man {command} » pour les options disponibles."
        );
        Self::failure(message, 2)
    }
}
