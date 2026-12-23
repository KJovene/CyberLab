use std::collections::BTreeSet;

/// Noms des listes de `-C` et de `-u`, chacun une fois. Ils sont rangés selon une empreinte de leur texte : des noms qui
/// commencent tous de la même façon ne sont pas relus à chaque comparaison.
#[derive(Default)]
pub(super) struct NameSet<'a> {
    names: BTreeSet<(u64, &'a str)>,
}

impl<'a> NameSet<'a> {
    pub(super) fn insert(&mut self, name: &'a str) {
        self.names.insert((fingerprint(name), name));
    }

    pub(super) fn contains(&self, name: &str) -> bool {
        self.names.contains(&(fingerprint(name), name))
    }

    pub(super) fn len(&self) -> usize {
        self.names.len()
    }

    pub(super) fn is_empty(&self) -> bool {
        self.names.is_empty()
    }
}

/// Presque toujours différente pour deux textes différents (FNV-1a) ; deux textes de même empreinte sont comparés.
fn fingerprint(text: &str) -> u64 {
    text.bytes().fold(0xcbf2_9ce4_8422_2325, |hash, byte| {
        (hash ^ u64::from(byte)).wrapping_mul(0x0100_0000_01b3)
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
