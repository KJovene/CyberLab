use super::NAME;
use super::port_ranges::PortRanges;
use crate::commands::CommandResult;
use crate::commands::options::known_letters;
use crate::limits::cost;

const USAGE: &str = "\
Nmap 7.94SVN ( https://nmap.org )
Usage: nmap [Scan Type(s)] [Options] {target specification}
TARGET SPECIFICATION:
  Can pass hostnames, IP addresses, networks (/24 only here)
  Ex: web01.test.local, 10.10.0.10, 10.10.0.0/24
PORT SPECIFICATION:
  -p <port ranges>: Only scan specified ports
    Ex: -p22; -p 22,80; -p 1-1024; -p-
SCAN TECHNIQUES / OPTIONS:
  -sV: Probe open ports to determine service/version info
  -sn: Ping Scan - disable port scan
  -Pn: Treat all hosts as online -- skip host discovery
(CyberLab) Tape « man nmap » pour l'aide en français.
";
const ILLEGAL_PORTS: &str = "Your port specifications are illegal.  Example of proper form: \"-100,200-1024,T:3000-4000,U:60000-\"\nQUITTING!";

/// Scan demandé sur la ligne de commande.
#[derive(Debug, Default)]
pub(super) struct Options {
    /// Ports de `-p` ; par défaut, les plus courants.
    pub(super) ports: Option<PortRanges>,
    /// `-sV`
    pub(super) detects_versions: bool,
    /// `-sn`
    pub(super) skips_ports: bool,
    /// `-Pn` : les machines muettes sont scannées quand même.
    pub(super) assumes_up: bool,
    pub(super) targets: Vec<String>,
}

impl Options {
    /// Les options de `nmap` sont des mots entiers : `-sV` n'est pas `-s -V`.
    /// Ajoute à `work` le travail de lire les arguments, jusqu'à celui qui est refusé.
    pub(super) fn parse(arguments: &[String], work: &mut u64) -> Result<Self, CommandResult> {
        let mut options = Self::default();
        let mut rest = arguments.iter();
        while let Some(argument) = rest.next() {
            match argument.as_str() {
                "-sV" => options.detects_versions = true,
                "-sn" => options.skips_ports = true,
                "-Pn" => options.assumes_up = true,
                "-p" => options.ports = Some(parse_ports(rest.next(), work)?),
                option if is_verbosity(option) => *work += cost::searched(option.len()),
                option if option.starts_with("-p") => {
                    options.ports = Some(parse_ports(option.get(2..), work)?);
                }
                option if option.starts_with('-') && option.len() > 1 => {
                    return Err(CommandResult::unsupported_option(NAME, option));
                }
                target => {
                    // Ce qui suit `/` n'est lu que derrière une adresse.
                    let name = target.split('/').next().unwrap_or(target);
                    *work += cost::scanned(target.len()) + 2 * cost::scanned(name.len());
                    options.targets.push(target.to_owned());
                }
            }
        }
        if options.targets.is_empty() {
            return Err(CommandResult::new(USAGE, "", 1));
        }
        Ok(options)
    }
}

/// `-v`, `-vv`…
fn is_verbosity(option: &str) -> bool {
    let letters = option.strip_prefix('-').unwrap_or_default();
    !letters.is_empty() && known_letters(option, |letter| letter == b'v') == letters.len()
}

fn parse_ports(spec: Option<impl AsRef<str>>, work: &mut u64) -> Result<PortRanges, CommandResult> {
    let ranges = spec.and_then(|spec| {
        *work += PortRanges::cost_of_parsing(spec.as_ref());
        PortRanges::parse(spec.as_ref())
    });
    ranges.ok_or_else(|| CommandResult::failure(ILLEGAL_PORTS, 1))
}
