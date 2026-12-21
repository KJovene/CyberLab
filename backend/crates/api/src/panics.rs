use std::fmt;
use std::panic::{self, Location};

/// Remplace le compte rendu d'un arrêt interne (« panic ») : son message peut citer une ligne tapée par le joueur, seul
/// l'endroit du code est écrit.
pub fn hide_messages() {
    panic::set_hook(Box::new(|details| {
        eprintln!("{}", Report(details.location()));
    }));
}

struct Report<'a>(Option<&'a Location<'a>>);

impl fmt::Display for Report<'_> {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("[cyberlab] Arrêt interne")?;
        match self.0 {
            Some(location) => write!(formatter, " à {location}."),
            None => formatter.write_str("."),
        }
    }
}
