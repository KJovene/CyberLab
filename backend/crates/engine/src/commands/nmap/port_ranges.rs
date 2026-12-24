use std::ops::RangeInclusive;

use crate::limits::cost;
use crate::text::{digits_length, parse_digits};

/// Travail de lire quatre ports d'une liste, en plus de leurs chiffres.
const FOUR_PORTS_COST: u64 = 11;
/// Travail de lire une liste, même courte.
const LIST_COST: u64 = 20;

/// Ensemble de ports écrit comme pour `nmap -p` : `22`, `22,80`, `20-25`, `-1024`, `-` (tous).
///
/// Gardé en plages triées et disjointes : le coût ne dépend pas de leur taille.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct PortRanges {
    ranges: Vec<RangeInclusive<u16>>,
    count: u32,
}

impl PortRanges {
    /// `None` si une partie n'est pas un port ou une plage de 1 à 65535. Ajoute à `work` le travail de lire, jusqu'à ce qui
    /// n'en est pas une.
    pub(super) fn parse(spec: &str, work: &mut u64) -> Option<Self> {
        let mut parts = Vec::new();
        let mut digits = 0;
        let mut rest = Some(spec);
        let is_list = loop {
            let Some((range, after)) = rest.and_then(|rest| read_range(rest, &mut digits)) else {
                break false;
            };
            parts.push(range);
            rest = after.strip_prefix(',');
            if rest.is_none() {
                break after.is_empty();
            }
        };
        *work += LIST_COST + 2 * cost::copied(spec.len()) + 2 * cost::measured(digits);
        *work += parts.len() as u64 * FOUR_PORTS_COST / 4;
        if !is_list {
            return None;
        }
        parts.sort_by_key(|range| *range.start());

        let mut ranges: Vec<RangeInclusive<u16>> = Vec::new();
        for range in parts {
            match ranges.last_mut() {
                Some(last) if *range.start() <= last.end().saturating_add(1) => {
                    *last = *last.start()..=*last.end().max(range.end());
                }
                _ => ranges.push(range),
            }
        }
        let size = |range: &RangeInclusive<u16>| u32::from(range.end() - range.start()) + 1;
        let count = ranges.iter().map(size).sum();
        Some(Self { ranges, count })
    }

    /// Nombre de ports.
    pub(super) fn count(&self) -> u32 {
        self.count
    }

    /// Nombre de plages.
    pub(super) fn length(&self) -> usize {
        self.ranges.len()
    }

    pub(super) fn contains(&self, port: u16) -> bool {
        self.ranges.iter().any(|range| range.contains(&port))
    }

    /// Tous les ports, dans l'ordre.
    pub(super) fn iter(&self) -> impl Iterator<Item = u16> {
        self.ranges.iter().cloned().flatten()
    }
}

/// Port ou plage qui commence `text`, et ce qui suit. Ajoute à `read` les chiffres lus.
fn read_range<'t>(text: &'t str, read: &mut usize) -> Option<(RangeInclusive<u16>, &'t str)> {
    let (first, after) = read_port(text, read)?;
    let (range, after) = match after.strip_prefix('-') {
        Some(last) => {
            let (last, after) = read_port(last, read)?;
            (first.unwrap_or(1)..=last.unwrap_or(u16::MAX), after)
        }
        None => (first?..=first?, after),
    };
    let is_valid = *range.start() >= 1 && !range.is_empty();
    is_valid.then_some((range, after))
}

/// Numéro qui commence `text`, s'il y en a un, et ce qui suit. `None` s'il est trop grand.
fn read_port<'t>(text: &'t str, read: &mut usize) -> Option<(Option<u16>, &'t str)> {
    /// Un numéro sans zéros en tête se lit plus vite octet par octet.
    const SHORT: usize = 6;
    let near = text.as_bytes().iter().take(SHORT);
    let end = near.take_while(|byte| byte.is_ascii_digit()).count();
    let end = if end == SHORT {
        digits_length(text)
    } else {
        end
    };
    *read += end;
    let (digits, after) = text.split_at(end);
    if digits.is_empty() {
        return Some((None, after));
    }
    Some((Some(parse_digits(digits)?), after))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ports(spec: &str) -> Option<Vec<u16>> {
        PortRanges::parse(spec, &mut 0).map(|ranges| ranges.iter().collect())
    }

    #[test]
    fn se_lisent_seuls_en_liste_ou_en_plage() {
        assert_eq!(ports("22"), Some(vec![22]));
        assert_eq!(ports("80,22"), Some(vec![22, 80]));
        assert_eq!(ports("20-25"), Some(vec![20, 21, 22, 23, 24, 25]));
        assert_eq!(ports("65534-"), Some(vec![65534, 65535]));
        assert_eq!(ports("-2"), Some(vec![1, 2]));
        assert_eq!(ports("00022"), Some(vec![22]));
    }

    #[test]
    fn les_plages_qui_se_touchent_ne_comptent_qu_une_fois() {
        let ranges = PortRanges::parse("22,20-25,26,23-30,80", &mut 0).unwrap();
        assert_eq!(ranges.count(), 12);
        assert!(ranges.contains(30) && ranges.contains(80));
        assert!(!ranges.contains(31) && !ranges.contains(19));
        assert_eq!(PortRanges::parse("-", &mut 0).unwrap().count(), 65535);
        assert_eq!(
            PortRanges::parse("-,1-65535", &mut 0).unwrap().count(),
            65535
        );
    }

    #[test]
    fn le_travail_s_arrete_a_ce_qui_n_est_pas_une_liste() {
        let work_of = |spec: &str| {
            let mut work = 0;
            PortRanges::parse(spec, &mut work);
            work
        };
        let ports = "22,".repeat(10_000);
        for (spec, expected) in [
            (format!("{ports}22"), 28_004),
            (ports.clone(), 28_002),
            (format!("x{ports}"), 170),
            (format!("22x{ports}"), 172),
            ("0".repeat(30_000) + "22", 672),
            ("9".repeat(30_000), 670),
        ] {
            assert_eq!(work_of(&spec), expected, "{}", &spec[..3]);
        }
    }

    #[test]
    fn les_formes_invalides_sont_refusees() {
        for spec in [
            "",
            "abc",
            "0",
            "65536",
            "25-20",
            "22,,80",
            "22-x",
            "0-5",
            "1-2-3",
            "99999999999999999999",
            "+5",
        ] {
            assert_eq!(ports(spec), None, "{spec}");
        }
    }
}
