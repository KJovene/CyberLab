use super::NAME;
use crate::commands::CommandResult;
use crate::commands::options::{Argument, OptionReader, OptionSpec};
use crate::limits::cost;
use crate::text::trim;

/// Travail de ranger un en-tête, en plus de son texte.
const HEADER_COST: u64 = 16;

const USAGE: &str = "curl: try 'curl --help' or 'curl --manual' for more information";

pub(super) type Flag = fn(&mut Options);
pub(super) type Setting = fn(&mut Options, &str) -> Result<(), CommandResult>;

pub(super) const OPTIONS: OptionSpec<Flag, Setting> = OptionSpec {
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
    /// Blancs retirés autour des noms et des valeurs des en-têtes, en octets.
    header_blanks: usize,
    /// `-i` : aussi les en-têtes de la réponse.
    pub(super) includes_head: bool,
    /// `-I` : seulement eux.
    pub(super) is_head_only: bool,
    pub(super) follows_redirects: bool,
    pub(super) is_silent: bool,
    pub(super) shows_errors: bool,
}

impl Options {
    pub(super) fn parse(
        arguments: &mut OptionReader<'_, Flag, Setting>,
    ) -> Result<Self, CommandResult> {
        let mut options = Self::default();
        let mut urls = Vec::new();
        for argument in arguments {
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

    /// Travail d'avoir recopié ces valeurs, et retiré les blancs autour de celles des en-têtes.
    pub(super) fn cost_of_reading(&self) -> u64 {
        let values = self.data.iter().chain([&self.url]);
        let copied = values.map(|value| 2 * cost::measured(value.len()));
        let method = self.method.as_ref().map_or(0, String::len);
        let headers = self.headers.iter().map(|(name, value)| {
            // Le nom est encore lu pour savoir s'il se répète.
            let read = 3 * cost::searched(name.len()) / 2;
            HEADER_COST + read + 2 * cost::copied(name.len() + value.len())
        });
        copied.chain(headers).sum::<u64>()
            + cost::copied(method)
            + cost::searched(2 * self.header_blanks)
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
        if let Some((name, value)) = fields.map(|(name, value)| (trim(name), trim(value))) {
            self.header_blanks += header.len() - name.len() - value.len();
            self.headers.push((name.to_owned(), value.to_owned()));
        }
        Ok(())
    }
}
