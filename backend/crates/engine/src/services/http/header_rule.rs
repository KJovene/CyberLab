use crate::text::trim;
use crate::world::Headers;

/// Directive `Header` d'Apache : change un en-tête des réponses.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct HeaderRule {
    /// `always` : aussi sur les réponses d'erreur.
    always: bool,
    action: Action,
    name: String,
    value: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Action {
    Set,
    SetIfEmpty,
    /// `append` et `add` : complète la valeur en place.
    Append,
    /// Comme `append`, sauf si la valeur y est déjà.
    Merge,
    Unset,
}

impl HeaderRule {
    /// Lit `[always|onsuccess] action nom [valeur]` ; `None` si la directive est mal formée.
    pub(super) fn parse(arguments: &[String]) -> Option<Self> {
        let (condition, rest) = arguments.split_first()?;
        let (always, rest) = match condition.to_ascii_lowercase().as_str() {
            "always" => (true, rest),
            "onsuccess" => (false, rest),
            _ => (false, arguments),
        };
        let action = Action::parse(rest.first()?)?;
        let name = rest.get(1).filter(|name| is_header_name(name))?;
        let value = match action {
            Action::Unset => "",
            _ => rest.get(2)?,
        };
        Some(Self {
            always,
            action,
            name: name.clone(),
            value: value.to_owned(),
        })
    }

    /// Applique la règle aux en-têtes d'une réponse de code `status`.
    pub(super) fn apply(&self, headers: &mut Headers, status: u16) {
        let is_success = (200..300).contains(&status);
        if !self.always && !is_success {
            return;
        }
        let current = headers.get(&self.name);
        let keeps_current = current.is_some_and(|current| match self.action {
            Action::SetIfEmpty => true,
            Action::Merge => current.split(',').any(|value| trim(value) == self.value),
            _ => false,
        });
        if keeps_current {
            return;
        }
        let previous = headers.remove(&self.name);
        if self.action == Action::Unset {
            return;
        }
        let value = match (&previous, self.action) {
            (Some((_, current)), Action::Append | Action::Merge) => {
                format!("{current}, {}", self.value)
            }
            _ => self.value.clone(),
        };
        let name = previous.map_or_else(|| self.name.clone(), |(name, _)| name);
        headers.set(name, value);
    }
}

impl Action {
    fn parse(text: &str) -> Option<Self> {
        match text.to_ascii_lowercase().as_str() {
            "set" => Some(Self::Set),
            "setifempty" => Some(Self::SetIfEmpty),
            "append" | "add" => Some(Self::Append),
            "merge" => Some(Self::Merge),
            "unset" => Some(Self::Unset),
            _ => None,
        }
    }
}

fn is_header_name(text: &str) -> bool {
    !text.is_empty() && text.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}
