use std::time::Duration;

use time::OffsetDateTime;
use time::format_description::well_known::Rfc3339;

/// Instant en temps universel, à la milliseconde.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct Timestamp(i64);

impl Timestamp {
    /// `ms` : millisecondes depuis 1970.
    pub const fn from_ms(ms: i64) -> Self {
        Self(ms)
    }

    pub const fn as_ms(self) -> i64 {
        self.0
    }

    /// Lit `AAAA-MM-JJTHH:MM:SS[.fraction]Z`. Les décimales au-delà de la milliseconde sont ignorées.
    pub fn parse_iso(text: &str) -> Option<Self> {
        // La norme admet aussi un décalage horaire et d'autres séparateurs ; pas les routes du jeu.
        if text.as_bytes().get(10) != Some(&b'T') || !text.ends_with('Z') {
            return None;
        }
        let date = OffsetDateTime::parse(text, &Rfc3339).ok()?;
        let ms = date.unix_timestamp_nanos().div_euclid(1_000_000);
        i64::try_from(ms).ok().map(Self)
    }

    /// Écrit la date comme `Date.toISOString()` : `2026-12-08T13:32:00.000Z`.
    pub fn to_iso(self) -> String {
        // Une date hors du calendrier (base altérée) s'affiche comme le 1er janvier 1970.
        let date = OffsetDateTime::from_unix_timestamp(self.0.div_euclid(1_000))
            .unwrap_or(OffsetDateTime::UNIX_EPOCH);
        format!(
            "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z",
            date.year(),
            u8::from(date.month()),
            date.day(),
            date.hour(),
            date.minute(),
            date.second(),
            self.0.rem_euclid(1_000),
        )
    }

    pub fn plus(self, duration: Duration) -> Self {
        Self(self.0.saturating_add(milliseconds(duration)))
    }

    pub fn minus(self, duration: Duration) -> Self {
        Self(self.0.saturating_sub(milliseconds(duration)))
    }
}

fn milliseconds(duration: Duration) -> i64 {
    i64::try_from(duration.as_millis()).unwrap_or(i64::MAX)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn une_date_s_ecrit_et_se_relit_comme_en_javascript() {
        for (ms, iso) in [
            (0, "1970-01-01T00:00:00.000Z"),
            (-1, "1969-12-31T23:59:59.999Z"),
            (951_827_696_007, "2000-02-29T12:34:56.007Z"),
            (1_796_736_720_000, "2026-12-08T13:32:00.000Z"),
        ] {
            assert_eq!(Timestamp::from_ms(ms).to_iso(), iso);
            assert_eq!(Timestamp::parse_iso(iso), Some(Timestamp::from_ms(ms)));
        }
    }

    #[test]
    fn les_decimales_sont_facultatives_et_coupees_a_la_milliseconde() {
        let ms = |text| Timestamp::parse_iso(text).map(Timestamp::as_ms);
        assert_eq!(ms("1970-01-01T00:00:01Z"), Some(1_000));
        assert_eq!(ms("1970-01-01T00:00:01.5Z"), Some(1_500));
        assert_eq!(ms("1970-01-01T00:00:01.123987654321Z"), Some(1_123));
    }

    #[test]
    fn une_date_mal_formee_est_refusee() {
        for text in [
            "",
            "hier",
            "2026-13-45T00:00:00Z",
            "2027-02-29T00:00:00Z",
            "2026-12-08",
            "2026-12-08T13:32Z",
            "2026-12-08 13:32:00Z",
            "2026-12-08t13:32:00z",
            "2026-12-08T13:32:00",
            "2026-12-08T13:32:00.Z",
            "2026-12-08T13:32:00+00:00",
            " 2026-12-08T13:32:00Z",
        ] {
            assert_eq!(Timestamp::parse_iso(text), None, "{text}");
        }
    }
}
