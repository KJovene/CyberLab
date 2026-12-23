use std::borrow::Cow;

use crate::calendar::UtcDate;
use crate::world::{Percent, Process};

/// Largeur de la colonne des utilisateurs ; un nom plus long y est coupé.
const USER_WIDTH: usize = 8;

/// Colonnes affichées.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub(super) enum Format {
    /// `ps`, `ps -e`
    #[default]
    Short,
    /// `ps ax`
    Bsd,
    /// `ps aux`
    User,
    /// `ps -f`
    Full,
}

impl Format {
    pub(super) fn header(self) -> &'static str {
        match self {
            Self::Short => "    PID TTY          TIME CMD\n",
            Self::Bsd => "    PID TTY      STAT   TIME COMMAND\n",
            Self::User => {
                "USER         PID %CPU %MEM    VSZ   RSS TTY      STAT START   TIME COMMAND\n"
            }
            Self::Full => "UID          PID    PPID  C STIME TTY          TIME CMD\n",
        }
    }

    /// Ligne d'un processus, tel qu'il est à l'heure `now_ms`.
    pub(super) fn row(self, process: &Process, now_ms: i64) -> String {
        let pid = process.pid().get();
        let terminal = process.terminal().unwrap_or("?");
        let seconds = process.cpu_seconds(now_ms);
        let command = || shown_command(process.command());
        let start = || {
            let started = UtcDate::from_ms(process.started_at_ms());
            started.to_start_column(UtcDate::from_ms(now_ms))
        };
        match self {
            Self::Short => {
                let (time, name) = (unix_time(seconds), process.short_name());
                format!("{pid:>7} {terminal:<8} {time:>8} {name}\n")
            }
            Self::Bsd => {
                let (state, time) = (process.state(), bsd_time(seconds));
                let command = command();
                format!("{pid:>7} {terminal:<8} {state:<4} {time:>6} {command}\n")
            }
            Self::User => format!(
                "{} {pid:>7} {:>4} {:>4} {:>6} {:>5} {terminal:<8} {:<4} {:<5} {:>6} {}\n",
                user_column(process.user()),
                cpu_column(process.cpu()),
                process.memory().to_string(),
                process.virtual_kb(),
                process.resident_kb(),
                process.state(),
                start(),
                bsd_time(seconds),
                command(),
            ),
            Self::Full => format!(
                "{} {pid:>7} {:>7} {:>2} {:<5} {terminal:<8} {:>8} {}\n",
                user_column(process.user()),
                process.parent().get(),
                process.cpu().whole().min(99),
                start(),
                unix_time(seconds),
                command(),
            ),
        }
    }
}

/// Ligne de commande, où un caractère de contrôle devient « ? » comme dans procps.
fn shown_command(command: &str) -> Cow<'_, str> {
    let is_control = |byte: u8| byte.is_ascii_control();
    if command.bytes().any(is_control) {
        Cow::Owned(command.replace(|c: char| c.is_ascii_control(), "?"))
    } else {
        Cow::Borrowed(command)
    }
}

/// `sauvega+` pour un nom trop long.
fn user_column(user: &str) -> String {
    if user.chars().count() > USER_WIDTH {
        let start: String = user.chars().take(USER_WIDTH - 1).collect();
        format!("{start}+")
    } else {
        format!("{user:<USER_WIDTH$}")
    }
}

/// À partir de 100 %, la décimale n'a plus de place.
fn cpu_column(cpu: Percent) -> String {
    if cpu.whole() >= 100 {
        cpu.whole().to_string()
    } else {
        cpu.to_string()
    }
}

/// `908:42` : minutes et secondes.
fn bsd_time(seconds: u64) -> String {
    format!("{}:{:02}", seconds / 60, seconds % 60)
}

/// `15:08:42`, précédé des jours s'il y en a : `02-03:10:00`.
fn unix_time(seconds: u64) -> String {
    let (minutes, hours, days) = (seconds / 60, seconds / 3_600, seconds / 86_400);
    let time = format!("{:02}:{:02}:{:02}", hours % 24, minutes % 60, seconds % 60);
    if days > 0 {
        format!("{days:02}-{time}")
    } else {
        time
    }
}
