use super::NAME;
use crate::commands::CommandResult;
use crate::text::parse_digits;
use crate::world::{Host, World, is_ipv4};

/// Ce qu'une cible désigne.
pub(super) enum Target<'w> {
    /// Une adresse, et sa machine si elle existe.
    Address { ip: String, host: Option<&'w Host> },
    /// Un réseau /24 : ses trois premiers nombres, avec le point final.
    Network { prefix: String },
}

impl<'w> Target<'w> {
    /// `None` si le nom est inconnu ; refus pour un masque autre que /24.
    pub(super) fn resolve(text: &str, world: &'w World) -> Result<Option<Self>, CommandResult> {
        if let Some((address, mask)) = split_mask(text) {
            if mask != "24" {
                return Err(unsupported_mask(mask));
            }
            let (prefix, _) = address.rsplit_once('.').unwrap_or((address, ""));
            let prefix = format!("{prefix}.");
            return Ok(Some(Self::Network { prefix }));
        }
        if let Some(id) = world.resolve_host(text, None) {
            let host = world.host(id);
            return Ok(Some(Self::Address {
                ip: host.ip().to_owned(),
                host: Some(host),
            }));
        }
        Ok(is_ipv4(text).then(|| Self::Address {
            ip: text.to_owned(),
            host: None,
        }))
    }

    /// Nombre d'adresses à tester.
    pub(super) fn address_count(&self) -> u32 {
        match self {
            Self::Address { .. } => 1,
            Self::Network { .. } => 256,
        }
    }
}

/// Machines allumées d'un réseau, par adresse.
pub(super) fn live_hosts<'w>(world: &'w World, prefix: &str) -> Vec<&'w Host> {
    let last_number = |host: &Host| -> Option<u8> {
        let (_, last) = host.ip().rsplit_once('.')?;
        parse_digits(last)
    };
    let mut hosts: Vec<&Host> = world
        .hosts()
        .map(|(_, host)| host)
        .filter(|host| host.is_up() && host.ip().starts_with(prefix))
        .collect();
    hosts.sort_by_key(|host| last_number(host));
    hosts
}

/// `10.10.0.0/24` : adresse et masque.
fn split_mask(text: &str) -> Option<(&str, &str)> {
    let (address, mask) = text.split_once('/')?;
    let is_number = !mask.is_empty() && mask.bytes().all(|byte| byte.is_ascii_digit());
    (is_ipv4(address) && is_number).then_some((address, mask))
}

fn unsupported_mask(mask: &str) -> CommandResult {
    let message = format!(
        "{NAME}: masque '/{mask}' non simulé dans CyberLab (seul /24 est disponible). Tape « man nmap » pour les options disponibles."
    );
    CommandResult::failure(message, 2)
}
