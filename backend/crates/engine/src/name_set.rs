use std::collections::BTreeSet;

/// Noms choisis par le joueur, chacun une fois. Ils sont rangés selon une empreinte de leur texte : des noms qui commencent
/// tous de la même façon ne sont pas relus à chaque comparaison.
pub(crate) struct NameSet<T> {
    names: BTreeSet<(u64, T)>,
}

impl<T> Default for NameSet<T> {
    fn default() -> Self {
        Self {
            names: BTreeSet::new(),
        }
    }
}

impl<T: AsRef<str> + Ord> NameSet<T> {
    /// Faux si le nom y est déjà.
    pub(crate) fn insert(&mut self, name: T) -> bool {
        self.names.insert((fingerprint(name.as_ref()), name))
    }

    pub(crate) fn len(&self) -> usize {
        self.names.len()
    }

    pub(crate) fn is_empty(&self) -> bool {
        self.names.is_empty()
    }
}

impl NameSet<&str> {
    pub(crate) fn contains(&self, name: &str) -> bool {
        self.names.contains(&(fingerprint(name), name))
    }
}

/// Presque toujours différente pour deux textes différents, qui sont comparés sinon. Lue huit octets à la fois : c'est FNV-1a,
/// dont chaque pas ramène en bas les bits du haut, que la multiplication n'y descend pas.
fn fingerprint(text: &str) -> u64 {
    let (chunks, rest) = text.as_bytes().as_chunks::<8>();
    let chunks = chunks.iter().map(|chunk| u64::from_le_bytes(*chunk));
    let rest = rest.iter().map(|byte| u64::from(*byte));
    chunks
        .chain(rest)
        .fold(0xcbf2_9ce4_8422_2325, |hash, part| {
            let hash = (hash ^ part).wrapping_mul(0x0100_0000_01b3);
            hash ^ (hash >> 32)
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn un_nom_repete_n_est_garde_qu_une_fois() {
        let mut names = NameSet::default();
        assert!(names.is_empty());
        for name in ["cron", "sshd", "cron", "crond", "é"] {
            names.insert(name);
        }
        assert_eq!(names.len(), 4);
        assert!(names.contains("cron") && names.contains("é"));
        assert!(!names.contains("cro") && !names.contains(""));
    }
}
