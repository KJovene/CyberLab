//! Recherche d'une commande dans les dossiers de `PATH`, pour `which` et `type`.

use std::borrow::Cow;

use super::CommandContext;
use super::programs::is_installed_in;
use crate::limits::{Interruption, cost};
use crate::vfs::NodeKind;

/// Bits `x` des trois classes.
const ANY_EXECUTE: u32 = 0o111;

/// Travail d'essayer un dossier, en plus de lire son chemin : la référence ne compte qu'une unité, quelle que soit
/// sa longueur.
const DIRECTORY_COST: u64 = 16;

/// Emplacements de `name` dans `PATH`, dans l'ordre : commandes installées et fichiers exécutables. Chaque dossier
/// essayé coûte une unité du travail de la ligne ; `None` s'il est épuisé.
pub(super) fn find_in_path(
    name: &str,
    context: &mut CommandContext<'_>,
) -> Result<Option<Vec<String>>, Interruption> {
    if name.contains('/') {
        context.charge_uncounted(cost::path(name))?;
        let path = context.resolve(name);
        let (directory, base) = path.rsplit_once('/').unwrap_or_default();
        let directory = if directory.is_empty() { "/" } else { directory };
        let is_found =
            is_installed_in(directory, base, context.registry()) || is_executable(&path, context);
        return Ok(Some(if is_found {
            vec![name.to_owned()]
        } else {
            Vec::new()
        }));
    }
    let search = context
        .environment()
        .get("PATH")
        .cloned()
        .unwrap_or_default();
    let mut found: Vec<String> = Vec::new();
    for written in search.split(':') {
        context.check_budget()?;
        if !context.spend_work(1) {
            return Ok(None);
        }
        let work = DIRECTORY_COST + cost::path(written) + 2 * cost::copied(name.len());
        context.charge_uncounted(work)?;
        let directory = match written.trim_end_matches('/') {
            _ if written.is_empty() => ".",
            "" => "/",
            trimmed => trimmed,
        };
        let shown = if directory == "/" {
            format!("/{name}")
        } else {
            format!("{directory}/{name}")
        };
        let path = if directory.starts_with('/') {
            Cow::Borrowed(shown.as_str())
        } else {
            Cow::Owned(context.resolve(&shown))
        };
        let is_found =
            is_installed_in(directory, name, context.registry()) || is_executable(&path, context);
        if is_found && !found.contains(&shown) {
            found.push(shown);
        }
    }
    Ok(Some(found))
}

fn is_executable(path: &str, context: &CommandContext<'_>) -> bool {
    let info = context.files().stat(path, context.credentials());
    info.is_ok_and(|info| {
        info.kind() == NodeKind::File && info.permissions().mode() & ANY_EXECUTE != 0
    })
}
