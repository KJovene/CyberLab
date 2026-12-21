use std::ops::RangeInclusive;

/// Ensemble de ports écrit comme pour `nmap -p` : `22`, `22,80`, `20-25`, `-1024`, `-` (tous).
///
/// Gardé en plages triées et disjointes : le coût ne dépend pas de leur taille.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PortRanges {
    ranges: Vec<RangeInclusive<u16>>,
}

impl PortRanges {
    /// `None` si une partie n'est pas un port ou une plage de 1 à 65535.
    pub fn parse(spec: &str) -> Option<Self> {
        let mut parts = spec
            .split(',')
            .map(parse_range)
            .collect::<Option<Vec<_>>>()?;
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
        Some(Self { ranges })
    }

    pub fn count(&self) -> u32 {
        let size = |range: &RangeInclusive<u16>| u32::from(range.end() - range.start()) + 1;
        self.ranges.iter().map(size).sum()
    }

    pub fn contains(&self, port: u16) -> bool {
        self.ranges.iter().any(|range| range.contains(&port))
    }

    /// Tous les ports, dans l'ordre.
    pub fn iter(&self) -> impl Iterator<Item = u16> {
        self.ranges.iter().cloned().flatten()
    }
}

fn parse_range(part: &str) -> Option<RangeInclusive<u16>> {
    let (first, last) = match part.split_once('-') {
        Some((first, last)) => (parse_port(first, 1)?, parse_port(last, u16::MAX)?),
        None => {
            let port = parse_port(part, 0)?;
            (port, port)
        }
    };
    (first >= 1 && first <= last).then_some(first..=last)
}

/// Un numéro de port, ou `default` si le texte est vide.
fn parse_port(text: &str, default: u16) -> Option<u16> {
    if text.is_empty() {
        return Some(default);
    }
    let digits_only = text.bytes().all(|byte| byte.is_ascii_digit());
    digits_only.then(|| text.parse().ok()).flatten()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ports(spec: &str) -> Option<Vec<u16>> {
        PortRanges::parse(spec).map(|ranges| ranges.iter().collect())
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
        let ranges = PortRanges::parse("22,20-25,26,23-30,80").unwrap();
        assert_eq!(ranges.count(), 12);
        assert!(ranges.contains(30) && ranges.contains(80));
        assert!(!ranges.contains(31) && !ranges.contains(19));
        assert_eq!(PortRanges::parse("-").unwrap().count(), 65535);
        assert_eq!(PortRanges::parse("-,1-65535").unwrap().count(), 65535);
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
