//! Monde simulé d'une partie : ses machines, leurs comptes et leurs services.

mod accounts;
mod disk_setup;
mod error;
mod host;
mod http;
mod network;
mod node_attributes;
mod service;
mod shadow;
mod sudoers;
#[cfg(test)]
mod tests;
mod users;

pub use accounts::Account;
pub use error::WorldError;
pub use host::{Host, HostBuilder, HostId};
pub use http::{Headers, HttpRequest, HttpResponse};
pub use network::{is_ipv4, latency_ms};
pub use node_attributes::NodeAttributes;
pub use service::{Service, ServiceContext};
pub use sudoers::{SudoEntry, SudoGrant, SudoRule, Sudoers};
pub use users::{Group, User, UserDatabase};

use crate::clock::SimClock;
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
