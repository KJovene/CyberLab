//! `ps` : les processus de la machine.

mod name_set;
mod selection;
mod table;
#[cfg(test)]
mod tests;

use super::text_output::TextOutput;
use super::{Command, CommandContext, CommandResult, Manual};
use crate::limits::{Interruption, cost};
use crate::world::{NewProcess, Pid, Process};
use selection::Selection;

static MANUAL: Manual = Manual {
    synopsis: &[
        "ps aux",
        "ps -ef",
        "ps [-e] [-f] [-u utilisateur] [-p numéros] [-C nom]",
    ],
    description: &[
        "ps liste les programmes qui tournent (processus) : leur numéro (PID), leur propriétaire, leur consommation (%CPU, %MEM), leur terminal et la commande qui les a lancés. Sans option, seulement ceux de ton terminal.",
        "Pour chercher un processus, combine-le avec grep, ou utilise pgrep.",
    ],
    options: &[
        (
            "aux",
            "tous les processus, avec l'utilisateur, %CPU, %MEM et la commande complète.",
        ),
        (
            "-ef",
            "tous les processus, avec le numéro du parent (PPID).",
        ),
        ("-e", "tous les processus, format court (aussi -A)."),
        ("-f", "format complet (UID, PPID, heure de lancement)."),
        ("-u nom", "les processus de cet utilisateur."),
        ("-p 1,42", "ces processus-là."),
        ("-C nom", "les processus qui portent ce nom."),
    ],
    examples: &[
        ("ps aux", "tous les processus de la machine."),
        (
            "ps aux | grep cron",
            "le démon cron (et la ligne du grep lui-même).",
        ),
        (
            "ps -ef | grep sshd",
            "les sessions SSH et leur processus parent.",
        ),
        ("ps -u www-data", "ce que fait le compte du serveur web."),
    ],
    not_simulated: Some("-o (colonnes choisies), --sort, --forest, f, -H, -L."),
    see_also: &["pgrep", "kill", "top", "systemctl"],
};

/// Lignes affichées entre deux vérifications du temps de rejeu.
const LINES_PER_CHECK: usize = 64;
/// Travail compté pour chaque processus examiné, ou commande du tube, en caractères ; celui de sa ligne s'y ajoute.
const PROCESS_COST: u64 = 32;
/// Caractères d'une ligne ordinaire du tableau.
const ROW_LENGTH: usize = 80;

pub(super) struct Ps;

impl Command for Ps {
    fn name(&self) -> &'static str {
        "ps"
    }

    fn summary(&self) -> &'static str {
        "Liste les processus de la machine (ps aux, ps -ef)."
    }

    fn manual(&self) -> &Manual {
        &MANUAL
    }

    fn run(&self, context: &mut CommandContext<'_>) -> Result<CommandResult, Interruption> {
        context.charge_arguments()?;
        let selection = match Selection::read(context)? {
            Ok(selection) => selection,
            Err(refusal) => return Ok(refusal),
        };
        let running = running_now(context)?;
        let examined = context.host().processes().list().len() as u64;
        context.charge_uncounted(examined * PROCESS_COST)?;
        let now_ms = context.now_ms();
        let user = context.credentials().user();
        let terminal = context.terminal();
        let table = context.host().processes().list();
        // Les numéros réservés suivent tous ceux de la table.
        let listed = table.iter().chain(&running);
        let listed = listed.filter(|process| selection.includes(process, user, terminal));
        let rows: Vec<String> = listed
            .map(|process| selection.format.row(process, now_ms))
            .collect();

        context.charge_uncounted(rows.iter().map(|row| cost_of_row(row)).sum())?;

        let mut output = TextOutput::new("ps");
        let mut goes_on = output.add(selection.format.header(), context);
        for (index, row) in rows.iter().enumerate() {
            if !goes_on {
                break;
            }
            if index % LINES_PER_CHECK == LINES_PER_CHECK - 1 {
                context.check_budget()?;
            }
            goes_on = output.add(row, context);
        }
        Ok(output.into_result(Vec::new(), u8::from(rows.is_empty())))
    }
}

/// Travail d'écrire une ligne du tableau : ses colonnes, puis ce qu'une longue commande y ajoute.
fn cost_of_row(row: &str) -> u64 {
    let columns = row.len().min(ROW_LENGTH);
    columns as u64 + cost::read(row.len() - columns)
}

/// `ps` lui-même et les autres commandes de son tube : trop brefs pour entrer dans la table, ils tournent pourtant.
/// Aucun quand la machine n'a plus de numéros.
fn running_now(context: &mut CommandContext<'_>) -> Result<Vec<Process>, Interruption> {
    let itself = [&["ps".to_owned()], context.arguments()].concat().join(" ");
    let siblings: Vec<Option<String>> = match context.pipe() {
        Some(pipe) => {
            context.charge_uncounted(pipe.count() as u64 * PROCESS_COST)?;
            pipe.siblings(context.environment()).collect()
        }
        None => vec![None],
    };
    let texts = siblings.iter().flatten();
    context.charge_uncounted(texts.map(|text| cost::examined(text.len())).sum())?;
    let count = u32::try_from(siblings.len()).unwrap_or(u32::MAX);
    let Some(first) = context.processes_mut().reserve(count) else {
        return Ok(Vec::new());
    };
    let new_process = |command: String| {
        NewProcess::new(context.credentials().user(), command, context.now_ms())
            .child_of(context.shell_pid().unwrap_or(Pid::INIT))
            .on_terminal(context.terminal())
    };
    let processes = (first.get()..).zip(siblings).map(|(pid, sibling)| {
        let process = match sibling {
            Some(command) => new_process(command).with_sizes(6_332, 2_112).in_state("S+"),
            None => new_process(itself.clone())
                .with_sizes(10_360, 3_972)
                .in_state("R+"),
        };
        process.with_pid(Pid::new(pid))
    });
    Ok(processes.collect())
}
