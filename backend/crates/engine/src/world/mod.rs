//! Monde simulé d'une partie : ses machines, leurs comptes, leurs services et leurs processus.

mod accounts;
mod disk_setup;
mod error;
mod host;
mod http;
mod network;
mod node_attributes;
mod processes;
mod service;
mod shadow;
mod sudoers;
#[cfg(test)]
mod tests;
mod users;
mod watches;

pub use accounts::Account;
pub use error::WorldError;
pub use host::{Host, HostBuilder, HostId};
pub use http::{Headers, HttpRequest, HttpResponse};
pub use network::{is_ipv4, latency_ms};
pub use node_attributes::NodeAttributes;
pub use processes::{
    Death, LoginId, LoginLog, LoginRecord, NewProcess, Percent, Pid, Process, ProcessTable,
    Reaction, Respawn, Signal, SignalEffect, SignalOutcome, StoppedUnit,
};
pub use service::{Service, ServiceContext};
pub use sudoers::{SudoEntry, SudoGrant, SudoRule, Sudoers};
pub use users::{Group, User, UserDatabase};
pub use watches::FileWatch;
pub(crate) use watches::ScriptStart;

use crate::clock::SimClock;
use crate::events::GameEvent;
use crate::limits::{Budget, Interruption};
use crate::vfs::Credentials;

/// Les machines d'une partie et son horloge.
#[derive(Debug)]
pub struct World {
    clock: SimClock,
    hosts: Vec<Host>,
    attacker: HostId,
}

impl World {
    /// Construit les machines, prêtes à jouer et datées de l'heure de `clock`. `attacker` est celle du
    /// joueur, qui y reçoit son compte.
    pub fn new(
        clock: SimClock,
        attacker: HostBuilder,
        others: Vec<HostBuilder>,
    ) -> Result<Self, WorldError> {
        let now_ms = clock.now_ms();
        let mut hosts = vec![attacker.with_player().build(now_ms)?];
        for host in others {
            hosts.push(host.build(now_ms)?);
        }
        Ok(Self {
            clock,
            hosts,
            attacker: HostId(0),
        })
    }

    pub fn clock(&self) -> &SimClock {
        &self.clock
    }

    pub fn clock_mut(&mut self) -> &mut SimClock {
        &mut self.clock
    }

    /// Machine du joueur.
    pub fn attacker(&self) -> HostId {
        self.attacker
    }

    /// Identité du joueur sur sa machine, même si la mission y a remplacé `/etc/passwd`.
    pub fn player(&self) -> Credentials {
        let users = self.host(self.attacker).users();
        let known = users.credentials_of(accounts::PLAYER);
        known.unwrap_or_else(|| {
            let id = accounts::FIRST_ID;
            Credentials::new(accounts::PLAYER, id, id, vec![id])
        })
    }

    pub fn host(&self, id: HostId) -> &Host {
        &self.hosts[id.0 as usize]
    }

    pub fn host_mut(&mut self, id: HostId) -> &mut Host {
        &mut self.hosts[id.0 as usize]
    }

    /// Relance, sur chaque machine, les processus tués avant ce pas d'horloge que cron ou leur service doit relancer,
    /// et renvoie les événements à noter. À appeler au début de chaque ligne : seul le premier appel d'un pas d'horloge
    /// a un effet.
    ///
    /// `charge` reçoit le nombre de caractères de chaque crontab lue pour décider, à compter au travail de la ligne.
    pub fn respawn_due(&mut self, charge: &mut dyn FnMut(u64)) -> Vec<GameEvent> {
        let now_ms = self.clock.now_ms();
        let hosts = self.hosts.iter_mut();
        hosts
            .flat_map(|host| host.respawn_due(now_ms, charge))
            .collect()
    }

    /// Teste les fichiers surveillés qui ont changé depuis le dernier appel, et renvoie les événements à noter. À appeler à
    /// la fin de chaque ligne.
    pub(crate) fn check_watches(
        &mut self,
        budget: &dyn Budget,
    ) -> Result<Vec<GameEvent>, Interruption> {
        let mut events = Vec::new();
        for host in &mut self.hosts {
            host.check_watches(budget, &mut events)?;
        }
        Ok(events)
    }

    /// Repère à prendre au début d'un script, pour [`World::check_script`].
    pub(crate) fn start_script(&self) -> ScriptStart {
        ScriptStart::of(self.hosts.iter())
    }

    /// Teste ce qui a été écrit dans les fichiers surveillés depuis le début d'un script, et renvoie les événements à
    /// noter. `charge` reçoit le nombre de caractères de chaque texte testé, à compter au travail de la ligne.
    pub(crate) fn check_script(
        &self,
        start: &ScriptStart,
        budget: &dyn Budget,
        charge: &mut dyn FnMut(u64),
    ) -> Result<Vec<GameEvent>, Interruption> {
        start.check(self.hosts.iter(), budget, charge)
    }

    /// Toutes les machines, celle du joueur d'abord.
    pub fn hosts(&self) -> impl Iterator<Item = (HostId, &Host)> {
        (0..).map(HostId).zip(&self.hosts)
    }

    /// Machine désignée par une adresse IP ou un nom. Avec `from`, la machine qui se connecte, une adresse de
    /// bouclage (`localhost`, `127.0.0.1`) la désigne elle-même.
    pub fn resolve_host(&self, target: &str, from: Option<HostId>) -> Option<HostId> {
        if from.is_some() && network::is_loopback(target) {
            return from;
        }
        let name = target.to_lowercase();
        self.hosts()
            .find(|(_, host)| host.ip() == target || host.hostname().to_lowercase() == name)
            .map(|(id, _)| id)
    }
}
