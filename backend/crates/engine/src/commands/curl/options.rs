use super::NAME;
use crate::commands::CommandResult;
use crate::commands::options::{Argument, OptionSpec};
use crate::text::trim;

const USAGE: &str = "curl: try 'curl --help' or 'curl --manual' for more information";

type Flag = fn(&mut Options);
type Setting = fn(&mut Options, &str) -> Result<(), CommandResult>;

const OPTIONS: OptionSpec<Flag, Setting> = OptionSpec {
    command: NAME,
    flags: &[
        ('i', |options| options.includes_head = true),
        ('I', |options| options.is_head_only = true),
        ('s', |options| options.is_silent = true),
        ('S', |options| options.shows_errors = true),
        ('L', |options| options.follows_redirects = true),
    ],
    valued: &[
        ('X', Options::set_method),
        ('d', Options::add_data),
        ('H', Options::add_header),
    ],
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
    missing_value: |_, letter| {
        let message = format!("curl: option -{letter}: requires parameter\n{USAGE}");
        CommandResult::failure(message, 2)
    },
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
            match argument? {
                Argument::Operand(url) => urls.push(url),
                Argument::Flag(set) => set(&mut options),
                Argument::Valued(set, value) => set(&mut options, value)?,
            }
        }
        // Une seule adresse est demandée : la première.
        let url = urls.first();
        let url = url.ok_or_else(|| CommandResult::failure(USAGE, 2))?;
        options.url = (*url).to_owned();
        Ok(options)
    }

    fn set_method(&mut self, method: &str) -> Result<(), CommandResult> {
        self.method = Some(method.to_owned());
        Ok(())
    }

    fn add_data(&mut self, data: &str) -> Result<(), CommandResult> {
        if data.starts_with('@') {
            return Err(CommandResult::unsupported_option(NAME, "-d @fichier"));
        }
        self.data.push(data.to_owned());
        Ok(())
    }

    /// Un en-tête sans nom ou sans « : » est ignoré, comme dans le vrai `curl`.
    fn add_header(&mut self, header: &str) -> Result<(), CommandResult> {
        let fields = header.split_once(':').filter(|(name, _)| !name.is_empty());
        let fields = fields.map(|(name, value)| (trim(name).into(), trim(value).into()));
        self.headers.extend(fields);
        Ok(())
    }
}
