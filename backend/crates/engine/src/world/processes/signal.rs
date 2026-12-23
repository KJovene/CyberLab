//! Signaux de Linux (x86-64).

use crate::text::parse_digits;

/// Nom et texte de `strsignal` des signaux ordinaires, à partir du numéro 1.
const STANDARD: [(&str, &str); 31] = [
    ("HUP", "Hangup"),
    ("INT", "Interrupt"),
    ("QUIT", "Quit"),
    ("ILL", "Illegal instruction"),
    ("TRAP", "Trace/breakpoint trap"),
    ("ABRT", "Aborted"),
    ("BUS", "Bus error"),
    ("FPE", "Floating point exception"),
    ("KILL", "Killed"),
    ("USR1", "User defined signal 1"),
    ("SEGV", "Segmentation fault"),
    ("USR2", "User defined signal 2"),
    ("PIPE", "Broken pipe"),
    ("ALRM", "Alarm clock"),
    ("TERM", "Terminated"),
    ("STKFLT", "Stack fault"),
    ("CHLD", "Child exited"),
    ("CONT", "Continued"),
    ("STOP", "Stopped (signal)"),
    ("TSTP", "Stopped"),
    ("TTIN", "Stopped (tty input)"),
    ("TTOU", "Stopped (tty output)"),
    ("URG", "Urgent I/O condition"),
    ("XCPU", "CPU time limit exceeded"),
    ("XFSZ", "File size limit exceeded"),
    ("VTALRM", "Virtual timer expired"),
    ("PROF", "Profiling timer expired"),
    ("WINCH", "Window changed"),
    ("IO", "I/O possible"),
    ("PWR", "Power failure"),
    ("SYS", "Bad system call"),
];
const ALIASES: [(&str, Signal); 3] = [
    ("IOT", Signal(6)),
    ("CLD", Signal(17)),
    ("POLL", Signal(29)),
];
/// Octets d'un nom de signal, au plus : `SIGRTMAX-30`, même écrit avec des lettres de quatre octets.
const LONGEST_NAME: usize = 44;
const REAL_TIME_MIN: u8 = 34;
const REAL_TIME_MAX: u8 = 64;

/// Signal que `kill` peut envoyer : 0 (rien, seulement une vérification), 1 à 31, ou un signal temps réel, 34 à 64.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Signal(u8);

/// Ce qu'un processus fait d'un signal.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Reaction {
    Ignore,
    Stop,
    Continue,
    Die,
}

impl Signal {
    /// N'envoie rien : dit si le processus existe et si on a le droit de le viser.
    pub const PROBE: Self = Self(0);
    pub const HUP: Self = Self(1);
    pub const KILL: Self = Self(9);
    pub const TERM: Self = Self(15);

    pub fn from_number(number: u8) -> Option<Self> {
        let is_known = number <= 31 || (REAL_TIME_MIN..=REAL_TIME_MAX).contains(&number);
        is_known.then_some(Self(number))
    }

    /// Faux si `text` est trop long pour nommer un signal.
    pub(crate) fn can_be_name(text: &str) -> bool {
        text.len() <= LONGEST_NAME
    }

    /// Signal écrit par le joueur : `9`, `KILL`, `SIGKILL`, `kill`, `RTMIN+1`.
    pub fn parse(text: &str) -> Option<Self> {
        if let Some(number) = parse_digits(text) {
            return Self::from_number(number);
        }
        if !Self::can_be_name(text) {
            return None;
        }
        let upper = text.to_uppercase();
        let name = upper.strip_prefix("SIG").unwrap_or(&upper);
        if let Some((_, signal)) = ALIASES.iter().find(|(alias, _)| *alias == name) {
            return Some(*signal);
        }
        let numbered = (1..).zip(&STANDARD);
        let standard = numbered.map(|(number, (known, _))| (known, Self(number)));
        let mut standard = standard.filter(|(known, _)| **known == name);
        standard
            .next()
            .map(|(_, signal)| signal)
            .or_else(|| Self::parse_real_time(name))
    }

    /// `RTMIN`, `RTMAX`, `RTMIN+n` et `RTMAX-n`, où `n` a un ou deux chiffres.
    fn parse_real_time(name: &str) -> Option<Self> {
        let (start, offset) = if let Some(offset) = name.strip_prefix("RTMIN") {
            (REAL_TIME_MIN, offset)
        } else {
            (REAL_TIME_MAX, name.strip_prefix("RTMAX")?)
        };
        if offset.is_empty() {
            return Some(Self(start));
        }
        let digits = offset.strip_prefix(['+', '-'])?;
        let distance = parse_digits::<u8>(digits).filter(|_| digits.len() <= 2)?;
        let number = if offset.starts_with('+') {
            start.checked_add(distance)
        } else {
            start.checked_sub(distance)
        };
        let number = number.filter(|number| (REAL_TIME_MIN..=REAL_TIME_MAX).contains(number));
        number.map(Self)
    }

    /// Tous les signaux, sauf 0, par numéro : la liste de `kill -l`.
    pub fn all() -> impl Iterator<Item = Self> {
        (1..=REAL_TIME_MAX).filter_map(Self::from_number)
    }

    pub fn number(self) -> u8 {
        self.0
    }

    /// Nom sans `SIG` : `KILL`, `RTMIN+3` ; `0` pour le signal 0, qui n'en a pas.
    pub fn name(self) -> String {
        if let Some((name, _)) = self.standard() {
            return (*name).to_owned();
        }
        match self.0 {
            REAL_TIME_MIN => "RTMIN".to_owned(),
            REAL_TIME_MAX => "RTMAX".to_owned(),
            35..=49 => format!("RTMIN+{}", self.0 - REAL_TIME_MIN),
            50..=63 => format!("RTMAX-{}", REAL_TIME_MAX - self.0),
            number => number.to_string(),
        }
    }

    /// Texte affiché quand un programme en meurt : « Killed », « Terminated ».
    pub fn description(self) -> String {
        match self.standard() {
            Some((_, text)) => (*text).to_owned(),
            None => format!("Real-time signal {}", self.0.saturating_sub(REAL_TIME_MIN)),
        }
    }

    /// Code de sortie d'un programme qui en meurt, comme le shell le donne.
    pub fn death_status(self) -> u8 {
        128 + self.0
    }

    /// Effet sur un programme qui n'a rien prévu pour ce signal.
    pub(super) fn default_reaction(self) -> Reaction {
        match self.0 {
            0 | 17 | 23 | 28 => Reaction::Ignore,
            18 => Reaction::Continue,
            19..=22 => Reaction::Stop,
            _ => Reaction::Die,
        }
    }

    /// `INT`, `QUIT`, `TERM`, `TSTP`, `TTIN` et `TTOU` : un shell interactif y survit.
    pub(super) fn is_ignored_by_shells(self) -> bool {
        matches!(self.0, 2 | 3 | 15 | 20..=22)
    }

    /// Fin normale d'un service pour systemd : `HUP`, `INT`, `PIPE` ou `TERM`.
    pub(super) fn is_clean_exit(self) -> bool {
        matches!(self.0, 1 | 2 | 13 | 15)
    }

    fn standard(self) -> Option<&'static (&'static str, &'static str)> {
        let index = self.0.checked_sub(1)?;
        STANDARD.get(usize::from(index))
    }
}
