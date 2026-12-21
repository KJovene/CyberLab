//! Mise en forme du rapport de `nmap`.

use super::options::Options;
use super::scan::{ScannedHost, port_count};
use crate::text::trim_end;
use crate::world::{Host, Service, latency_ms};

/// Ports fermés détaillés au plus ; au-delà, seul leur nombre est donné.
const MAX_LISTED_CLOSED_PORTS: u32 = 25;

/// Ligne du tableau des ports.
struct Row {
    port: u16,
    state: &'static str,
    service: String,
    version: String,
}

/// Partie du rapport consacrée à une machine.
pub(super) fn host_report(scanned: &ScannedHost, options: &Options) -> String {
    let mut report = format!("Nmap scan report for {}\n", label(scanned));
    if scanned.is_alive {
        let latency = latency_seconds(latency_ms(&scanned.ip));
        report.push_str(&format!("Host is up ({latency}s latency).\n"));
    } else {
        report.push_str("Host is up.\n");
    }
    if !options.skips_ports {
        report.push_str(&ports_report(scanned, options));
        report.push('\n');
    }
    report
}

fn ports_report(scanned: &ScannedHost, options: &Options) -> String {
    let (closed_state, reason) = if scanned.is_alive {
        ("closed", "reset")
    } else {
        ("filtered", "no-response")
    };
    let open = scanned.open_services(options);
    let port_count = port_count(options);
    let closed_count = port_count - open.len() as u32;
    let hides_closed = closed_count > MAX_LISTED_CLOSED_PORTS;

    let mut report = String::new();
    if hides_closed && open.is_empty() {
        let name = label(scanned);
        report.push_str(&format!(
            "All {port_count} scanned ports on {name} are in ignored states.\n"
        ));
    }
    if hides_closed {
        report.push_str(&format!(
            "Not shown: {closed_count} {closed_state} tcp ports ({reason})\n"
        ));
    }
    if hides_closed && open.is_empty() {
        return report;
    }

    let mut rows: Vec<Row> = open.iter().map(|service| Row::open(*service)).collect();
    if let Some(ranges) = options.ports.as_ref().filter(|_| !hides_closed) {
        let is_open = |port| open.iter().any(|service| service.port() == port);
        let closed = ranges.iter().filter(|port| !is_open(*port));
        rows.extend(closed.map(|port| Row::closed(port, closed_state)));
        rows.sort_by_key(|row| row.port);
    }
    report.push_str(&table(&rows, options.detects_versions));
    let is_linux = scanned.host.is_some_and(runs_linux);
    if options.detects_versions && !open.is_empty() && is_linux {
        report.push_str("Service Info: OS: Linux; CPE: cpe:/o:linux:linux_kernel\n");
    }
    report
}

impl Row {
    fn open(service: &dyn Service) -> Self {
        Self {
            port: service.port(),
            state: "open",
            service: service.name().to_owned(),
            version: service.version().to_owned(),
        }
    }

    fn closed(port: u16, state: &'static str) -> Self {
        Self {
            port,
            state,
            service: usual_service(port).to_owned(),
            version: String::new(),
        }
    }

    fn port_label(&self) -> String {
        format!("{}/tcp", self.port)
    }
}

/// Tableau aux colonnes alignées, avec ses titres.
fn table(rows: &[Row], shows_versions: bool) -> String {
    let width = |title: &str, cells: &dyn Fn(&Row) -> usize| {
        rows.iter().map(cells).max().unwrap_or(0).max(title.len()) + 1
    };
    let port_width = width("PORT", &|row| row.port_label().len());
    let state_width = width("STATE", &|row| row.state.len());
    let service_width = width("SERVICE", &|row| row.service.chars().count());

    let line = |port: &str, state: &str, service: &str, version: &str| {
        let start = format!("{port:port_width$}{state:state_width$}{service}");
        let full = if shows_versions {
            let padding = service_width - service.chars().count();
            format!("{start}{:padding$}{version}", "")
        } else {
            start
        };
        format!("{}\n", trim_end(&full))
    };
    let mut table = line("PORT", "STATE", "SERVICE", "VERSION");
    for row in rows {
        let port = row.port_label();
        table.push_str(&line(&port, row.state, &row.service, &row.version));
    }
    table
}

/// `web01.test.local (10.10.0.10)`, ou l'adresse seule.
fn label(scanned: &ScannedHost) -> String {
    match scanned.host {
        Some(host) => format!("{} ({})", host.hostname(), scanned.ip),
        None => scanned.ip.clone(),
    }
}

fn runs_linux(host: &Host) -> bool {
    let os = host.os().to_lowercase();
    os.contains("linux") || os.contains("ubuntu")
}

/// Service habituel d'un port fermé.
fn usual_service(port: u16) -> &'static str {
    match port {
        21 => "ftp",
        22 => "ssh",
        25 => "smtp",
        80 => "http",
        443 => "https",
        3306 => "mysql",
        8080 => "http-proxy",
        _ => "unknown",
    }
}

pub(super) fn plural(count: u32, one: &str, many: &str) -> String {
    format!("{count} {}", if count == 1 { one } else { many })
}

/// Latence en secondes, avec deux chiffres significatifs (elle est entre 0,2 et 1,5 ms).
fn latency_seconds(ms: f64) -> String {
    let seconds = ms / 1000.0;
    let decimals = if seconds < 0.001 { 5 } else { 4 };
    format!("{seconds:.decimals$}")
}

/// Durée en secondes, à deux décimales, arrondie comme `toFixed` de JavaScript : une moitié exacte
/// (0,125 s) monte, alors que Rust choisit le chiffre pair.
pub(super) fn seconds(ms: u64) -> String {
    let is_exact_half = ms % 250 == 125;
    let ms = if is_exact_half { ms + 5 } else { ms };
    format!("{:.2}", ms as f64 / 1000.0)
}
