//! Dates du calendrier, en temps universel (UTC).

use std::fmt;

const MS_PER_DAY: i64 = 86_400_000;
const WEEKDAYS: [&str; 7] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS: [&str; 12] = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];
/// Le 1er janvier 1970 était un jeudi.
const EPOCH_WEEKDAY: i64 = 4;

/// Date et heure UTC. S'affiche à la minute près : `2026-12-08 13:32`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct UtcDate {
    /// Jours écoulés depuis le 1er janvier 1970.
    days: i64,
    ms_of_day: i64,
}

impl UtcDate {
    /// `ms` : millisecondes depuis 1970.
    pub fn from_ms(ms: i64) -> Self {
        Self {
            days: ms.div_euclid(MS_PER_DAY),
            ms_of_day: ms.rem_euclid(MS_PER_DAY),
        }
    }

    /// Date des en-têtes HTTP : `Tue, 08 Dec 2026 13:32:00 GMT`.
    pub fn to_http(self) -> String {
        let (year, month, day) = self.year_month_day();
        let weekday = WEEKDAYS[(self.days + EPOCH_WEEKDAY).rem_euclid(7) as usize];
        let month = MONTHS[month as usize - 1];
        let (hour, minute, second) = self.hour_minute_second();
        format!("{weekday}, {day:02} {month} {year:04} {hour:02}:{minute:02}:{second:02} GMT")
    }

    /// Date de lancement d'un processus, comme `ps` l'affiche à la date `now` : l'heure s'il est du jour, sinon le jour
    /// (`Dec08`), sinon l'année.
    pub fn to_start_column(self, now: Self) -> String {
        let (year, month, day) = self.year_month_day();
        if year != now.year_month_day().0 {
            return year.to_string();
        }
        if self.days != now.days {
            return format!("{}{day:02}", MONTHS[month as usize - 1]);
        }
        let (hour, minute, _) = self.hour_minute_second();
        format!("{hour:02}:{minute:02}")
    }

    /// Année, mois (1 à 12) et jour, par des cycles de 400 ans qui commencent un 1er mars : le 29 février
    /// tombe ainsi en fin d'année.
    fn year_month_day(self) -> (i64, i64, i64) {
        const DAYS_PER_CYCLE: i64 = 146_097;
        const DAYS_FROM_YEAR_0_TO_1970: i64 = 719_468;
        let days = self.days + DAYS_FROM_YEAR_0_TO_1970;
        let cycle = days.div_euclid(DAYS_PER_CYCLE);
        let day_of_cycle = days.rem_euclid(DAYS_PER_CYCLE);
        let year_of_cycle = (day_of_cycle - day_of_cycle / 1_460 + day_of_cycle / 36_524
            - day_of_cycle / 146_096)
            / 365;
        let day_of_year =
            day_of_cycle - (365 * year_of_cycle + year_of_cycle / 4 - year_of_cycle / 100);
        let month_from_march = (5 * day_of_year + 2) / 153;
        let day = day_of_year - (153 * month_from_march + 2) / 5 + 1;
        let (month, next_year) = if month_from_march < 10 {
            (month_from_march + 3, 0)
        } else {
            (month_from_march - 9, 1)
        };
        (cycle * 400 + year_of_cycle + next_year, month, day)
    }

    fn hour_minute_second(self) -> (i64, i64, i64) {
        let seconds = self.ms_of_day / 1_000;
        (seconds / 3_600, seconds / 60 % 60, seconds % 60)
    }
}

impl fmt::Display for UtcDate {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let (year, month, day) = self.year_month_day();
        let (hour, minute, _) = self.hour_minute_second();
        write!(
            formatter,
            "{year}-{month:02}-{day:02} {hour:02}:{minute:02}"
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn les_dates_sont_celles_de_javascript() {
        for (ms, http, short) in [
            (0, "Thu, 01 Jan 1970 00:00:00 GMT", "1970-01-01 00:00"),
            (-1, "Wed, 31 Dec 1969 23:59:59 GMT", "1969-12-31 23:59"),
            (
                951_827_696_000,
                "Tue, 29 Feb 2000 12:34:56 GMT",
                "2000-02-29 12:34",
            ),
            (
                1_796_736_720_000,
                "Tue, 08 Dec 2026 13:32:00 GMT",
                "2026-12-08 13:32",
            ),
            (
                4_102_444_799_999,
                "Thu, 31 Dec 2099 23:59:59 GMT",
                "2099-12-31 23:59",
            ),
        ] {
            let date = UtcDate::from_ms(ms);
            assert_eq!(date.to_http(), http);
            assert_eq!(date.to_string(), short);
        }
    }
}
