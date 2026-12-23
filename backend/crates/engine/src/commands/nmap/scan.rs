use super::options::Options;
use super::port_ranges::PortRanges;
use super::report;
use super::target::{Target, live_hosts};
use crate::calendar::UtcDate;
use crate::commands::CommandContext;
use crate::commands::CommandResult;
use crate::events::GameEvent;
use crate::limits::{Interruption, cost};
use crate::world::{Host, Service, World, latency_ms};

/// Travail de raconter une machine : voir [`Scan::work`].
const HOST_COST: u64 = 1_000;
/// Travail de chercher un nom inconnu, puis d'écrire qu'il l'est, en plus de le recopier.
const NAME_COST: u64 = 24;
/// Ports testés sans `-p`.
const COMMON_PORT_COUNT: u32 = 1000;

/// Scan prêt à être raconté : les machines qu'il rapporte, dans l'ordre des cibles puis des adresses.
pub(super) struct Scan<'w> {
    options: &'w Options,
    hosts: Vec<ScannedHost<'w>>,
    unknown_names: Vec<&'w str>,
    target_count: u32,
    address_count: u32,
    /// Des adresses n'ont pas répondu.
    has_silent_addresses: bool,
    has_network: bool,
}

/// Adresse rapportée par le scan.
pub(super) struct ScannedHost<'w> {
    pub(super) ip: String,
    pub(super) host: Option<&'w Host>,
    pub(super) is_alive: bool,
}

impl<'w> Scan<'w> {
    pub(super) fn new(options: &'w Options) -> Self {
        Self {
            options,
            hosts: Vec::new(),
            unknown_names: Vec::new(),
            target_count: 0,
            address_count: 0,
            has_silent_addresses: false,
            has_network: false,
        }
    }

    /// Ajoute une cible telle qu'elle est écrite ; refus si sa forme n'est pas simulée.
    pub(super) fn add_target(
        &mut self,
        text: &'w str,
        world: &'w World,
    ) -> Result<(), CommandResult> {
        match Target::resolve(text, world)? {
            Some(target) => self.add(target, world),
            None => self.unknown_names.push(text),
        }
        Ok(())
    }

    fn add(&mut self, target: Target<'w>, world: &'w World) {
        self.target_count += 1;
        self.address_count += target.address_count();
        match target {
            Target::Address { ip, host } => {
                let is_alive = host.is_some_and(Host::is_up);
                if is_alive || self.options.assumes_up {
                    self.hosts.push(ScannedHost { ip, host, is_alive });
                } else {
                    self.has_silent_addresses = true;
                }
            }
            Target::Network { prefix } => {
                self.has_network = true;
                let alive = live_hosts(world, &prefix).into_iter();
                self.hosts.extend(alive.map(|host| ScannedHost {
                    ip: host.ip().to_owned(),
                    host: Some(host),
                    is_alive: true,
                }));
            }
        }
    }

    /// Travail de raconter ce scan, en caractères : la référence n'en compte que les découvertes.
    pub(super) fn work(&self) -> u64 {
        let ranges = self.options.ports.as_ref().map_or(0, PortRanges::length);
        let of_host = HOST_COST + ranges as u64;
        let unknown = self.unknown_names.iter();
        let unknown = unknown.map(|name| cost::copied(name.len()) + NAME_COST);
        self.hosts.len() as u64 * of_host + unknown.sum::<u64>()
    }

    /// Découvertes du scan, dans l'ordre du rapport.
    pub(super) fn events(&self) -> Vec<GameEvent> {
        let mut events = Vec::new();
        for scanned in self.hosts.iter().filter(|scanned| scanned.is_alive) {
            let host = || scanned.ip.clone();
            events.push(GameEvent::HostDiscovered { host: host() });
            if !self.options.skips_ports {
                let open = scanned.open_services(self.options).into_iter();
                events.extend(open.map(|service| GameEvent::PortDiscovered {
                    host: host(),
                    port: service.port(),
                }));
            }
        }
        events
    }

    /// Ce que `nmap` affiche, à l'heure simulée `now_ms`.
    pub(super) fn report(
        &self,
        now_ms: i64,
        context: &CommandContext<'_>,
    ) -> Result<CommandResult, Interruption> {
        let mut output = format!(
            "Starting Nmap 7.94SVN ( https://nmap.org ) at {} UTC\n",
            UtcDate::from_ms(now_ms)
        );
        let unknown = self.unknown_names.iter();
        let mut errors: Vec<String> = unknown
            .map(|name| format!("Failed to resolve \"{name}\"."))
            .collect();
        if self.target_count == 0 {
            errors.push("WARNING: No targets were specified, so 0 hosts scanned.".to_owned());
            output.push_str("Nmap done: 0 IP addresses (0 hosts up) scanned in 0.03 seconds\n");
            return Ok(CommandResult::new(output, errors.join("\n"), 0));
        }
        for scanned in &self.hosts {
            context.check_budget()?;
            output.push_str(&report::host_report(scanned, self.options));
        }
        if self.has_silent_addresses && self.target_count == 1 {
            output.push_str("Note: Host seems down. If it is really up, but blocking our ping probes, try -Pn\n");
        }
        if self.options.detects_versions && !self.options.skips_ports && !self.hosts.is_empty() {
            output.push_str("Service detection performed. Please report any incorrect results at https://nmap.org/submit/ .\n");
        }
        output.push_str(&format!(
            "Nmap done: {} ({} up) scanned in {} seconds\n",
            report::plural(self.address_count, "IP address", "IP addresses"),
            report::plural(self.hosts.len() as u32, "host", "hosts"),
            report::seconds(self.duration_ms())
        ));
        Ok(CommandResult::new(output, errors.join("\n"), 0))
    }

    /// Durée simulée, d'après la latence de chaque machine.
    fn duration_ms(&self) -> u64 {
        let options = self.options;
        let probes = if options.skips_ports { 20.0 } else { 200.0 };
        let of_host = |scanned: &ScannedHost| {
            let detects = options.detects_versions && !options.skips_ports && scanned.is_alive;
            let scan = (latency_ms(&scanned.ip) * probes).round() as u64;
            scan + if detects { 600 } else { 0 }
        };
        let waiting = if self.has_silent_addresses {
            3000
        } else if self.has_network {
            1000
        } else {
            0
        };
        100 + self.hosts.iter().map(of_host).sum::<u64>() + waiting
    }
}

impl<'w> ScannedHost<'w> {
    /// Services joignables parmi les ports testés, par numéro de port.
    pub(super) fn open_services(&self, options: &Options) -> Vec<&'w dyn Service> {
        let services = self.host.filter(|_| self.is_alive).map(Host::services);
        let is_scanned = |port| {
            let ranges = options.ports.as_ref();
            // Les ports les plus courants comprennent ceux de tous les services simulés.
            ranges.is_none_or(|ranges| ranges.contains(port))
        };
        let mut open: Vec<&dyn Service> = services
            .into_iter()
            .flatten()
            .map(|service| service.as_ref())
            .filter(|service| is_scanned(service.port()))
            .collect();
        open.sort_by_key(|service| service.port());
        open
    }
}

/// Nombre de ports testés sur chaque machine.
pub(super) fn port_count(options: &Options) -> u32 {
    let ranges = options.ports.as_ref();
    ranges.map_or(COMMON_PORT_COUNT, |ranges| ranges.count())
}
