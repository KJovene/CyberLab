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
