use super::NAME;
use crate::commands::CommandResult;
use crate::commands::options::{Argument, OptionError, OptionSpec};
use crate::text::trim;

const USAGE: &str = "curl: try 'curl --help' or 'curl --manual' for more information";

const OPTIONS: OptionSpec = OptionSpec {
    flags: "iIsSL",
    valued: "XdH",
    long: &[
        ("--include", 'i'),
        ("--head", 'I'),
        ("--silent", 's'),
        ("--show-error", 'S'),
        ("--location", 'L'),
        ("--request", 'X'),
        ("--data", 'd'),
        ("--header", 'H'),
    ],
    has_end_marker: false,
};

/// Requête demandée sur la ligne de commande.
#[derive(Debug, Default)]
pub(super) struct Options {
    pub(super) url: String,
    /// Méthode imposée par `-X`.
    pub(super) method: Option<String>,
    pub(super) data: Vec<String>,
    pub(super) headers: Vec<(String, String)>,
    /// `-i` : aussi les en-têtes de la réponse.
    pub(super) includes_head: bool,
    /// `-I` : seulement eux.
    pub(super) is_head_only: bool,
    pub(super) follows_redirects: bool,
    pub(super) is_silent: bool,
    pub(super) shows_errors: bool,
}

impl Options {
    pub(super) fn parse(arguments: &[String]) -> Result<Self, CommandResult> {
        let mut options = Self::default();
        let mut urls = Vec::new();
        for argument in OPTIONS.read(arguments) {
            match argument.map_err(refusal)? {
                Argument::Operand(url) => urls.push(url),
                Argument::Flag(letter) => options.set_flag(letter),
                Argument::Valued(letter, value) => options.set_value(letter, value)?,
            }
        }
        // Une seule adresse est demandée : la première.
        let url = urls.first();
        let url = url.ok_or_else(|| CommandResult::failure(USAGE, 2))?;
        options.url = (*url).to_owned();
        Ok(options)
    }

    fn set_flag(&mut self, letter: char) {
        match letter {
            'i' => self.includes_head = true,
            'I' => self.is_head_only = true,
            'L' => self.follows_redirects = true,
            's' => self.is_silent = true,
            'S' => self.shows_errors = true,
            _ => {}
        }
    }

    fn set_value(&mut self, letter: char, value: &str) -> Result<(), CommandResult> {
        match letter {
            'X' => self.method = Some(value.to_owned()),
            'd' if value.starts_with('@') => {
                return Err(CommandResult::unsupported_option(NAME, "-d @fichier"));
            }
            'd' => self.data.push(value.to_owned()),
            // `-H` : un en-tête sans nom ou sans « : » est ignoré.
            _ => {
                let header = value.split_once(':').filter(|(name, _)| !name.is_empty());
                let header = header.map(|(name, text)| (trim(name).into(), trim(text).into()));
                self.headers.extend(header);
            }
        }
        Ok(())
    }
}

fn refusal(error: OptionError) -> CommandResult {
    match error {
        OptionError::Unsupported(option) => CommandResult::unsupported_option(NAME, &option),
        OptionError::MissingValue(letter) => CommandResult::failure(
            format!("curl: option -{letter}: requires parameter\n{USAGE}"),
            2,
        ),
    }
}
