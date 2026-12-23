//! `nmap` : machines et ports ouverts d'un réseau.

mod options;
mod port_ranges;
mod report;
mod scan;
mod target;
#[cfg(test)]
mod tests;

use options::Options;
use scan::Scan;

use super::{Command, CommandContext, CommandResult, Manual};
use crate::limits::{Interruption, cost};

const NAME: &str = "nmap";

static MANUAL: Manual = Manual {
    synopsis: &["nmap [-sV] [-sn] [-Pn] [-p ports] cible..."],
    description: &[
        "nmap explore un réseau : il repère les machines allumées et, pour chacune, les ports ouverts. Un port est une porte numérotée par laquelle un service accepte des connexions : 22 pour SSH, 80 pour le web, 443 pour le web chiffré. C'est la première étape de presque tout test d'intrusion.",
        "La cible est une adresse IP, un nom de machine ou un réseau /24 (256 adresses). Dans le résultat, open veut dire qu'un service écoute, closed que la machine répond mais que personne n'écoute, filtered qu'un pare-feu empêche de savoir.",
        "Ne scanne que des machines pour lesquelles tu as une autorisation.",
    ],
    options: &[
        (
            "-p ports",
            "ne teste que ces ports : -p 80, -p 22,80, -p 1-1024, ou -p- pour les 65535 (par défaut : les 1000 plus courants).",
        ),
        (
            "-sV",
            "détecte le logiciel et la version derrière chaque port ouvert.",
        ),
        (
            "-sn",
            "découverte seule : les machines allumées, sans scanner leurs ports.",
        ),
        (
            "-Pn",
            "ne vérifie pas d'abord que la machine répond (utile si le ping est bloqué).",
        ),
        ("-v", "plus de détails (accepté, sans effet dans CyberLab)."),
    ],
    examples: &[
        ("nmap 10.10.0.10", "les 1000 ports courants d'une machine."),
        (
            "nmap -sV 10.10.0.10",
            "idem, avec les versions des services.",
        ),
        ("nmap -p 80,443 10.10.0.10", "seulement les ports web."),
        (
            "nmap -sn 10.10.0.0/24",
            "quelles machines sont allumées sur le réseau ?",
        ),
    ],
    not_simulated: Some(
        "-O (système), -A, -sC et les scripts (--script), -sU, -sS, -T, -oN et les autres sorties.",
    ),
    see_also: &["ping", "nc", "curl", "ss"],
};

/// Travail de lire les arguments, en caractères : les ports de `-p` un par un, le reste d'un seul parcours.
fn work_of(arguments: &[String]) -> u64 {
    let previous = std::iter::once("").chain(arguments.iter().map(String::as_str));
    let works = previous.zip(arguments).map(|(previous, argument)| {
        if previous == "-p" || argument.starts_with("-p") {
            argument.len() as u64
        } else {
            3 * cost::scanned(argument.len())
        }
    });
    works.sum()
}

pub(super) struct Nmap;

impl Command for Nmap {
    fn name(&self) -> &'static str {
        NAME
    }

    fn summary(&self) -> &'static str {
        "Scanne les ports et services d'une machine ou d'un réseau."
    }

    fn manual(&self) -> &Manual {
        &MANUAL
    }

    /// Chaque port et chaque nom de machine est analysé caractère par caractère.
    fn run(&self, context: &mut CommandContext<'_>) -> Result<CommandResult, Interruption> {
        context.charge_uncounted(work_of(context.arguments()))?;
        let options = match Options::parse(context.arguments()) {
            Ok(options) => options,
            Err(refusal) => return Ok(refusal),
        };
        let mut scan = Scan::new(&options);
        for target in &options.targets {
            context.check_budget()?;
            if let Err(refusal) = scan.add_target(target, context.world()) {
                return Ok(refusal);
            }
        }
        let events = scan.events();
        let work = scan.work();
        let result = scan.report(context.world().clock().now_ms(), context)?;
        context.charge_uncounted(work)?;
        for event in events {
            context.check_budget()?;
            context.emit(event);
        }
        Ok(result)
    }
}
