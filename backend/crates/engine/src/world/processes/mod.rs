//! Processus d'une machine : la table que montre `ps`, les signaux, les unités systemd et les relances de cron.
//!
//! Tout se déduit de la description de la machine et des actions du joueur : le même journal redonne les mêmes
//! numéros.

mod cron;
mod delivery;
mod logins;
mod percent;
mod preparation;
mod process;
mod respawn;
mod signal;
mod table;
#[cfg(test)]
mod tests;
mod unit_catalog;
mod units;

pub(super) use cron::{CRONTAB_GID, CRONTABS_DIRECTORY};
pub use delivery::{Death, SignalEffect, SignalOutcome, StoppedUnit};
pub use logins::{LoginId, LoginLog, LoginRecord};
pub use percent::Percent;
pub(super) use preparation::{PLAYER_UPTIME_S, server_uptime_s};
pub use process::{NewProcess, Pid, Process, Respawn};
pub use signal::{Reaction, Signal};
pub use table::ProcessTable;
pub(super) use unit_catalog::unit_of;
