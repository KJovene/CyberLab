use std::collections::BTreeMap;

use crate::limits::LimitExceeded;
use crate::shell::SharedText;

/// Place de toutes les variables d'un shell, noms compris, en octets.
const MAX_SIZE: usize = 16 * 1024 * 1024;
const SIZE_LIMIT: LimitExceeded =
    LimitExceeded::new("nombre d'octets occupés par les variables", MAX_SIZE as u64);

/// Variables d'un shell. Une valeur est partagée entre les copies d'un shell, jamais recopiée.
#[derive(Debug, Clone, Default)]
pub struct Environment {
    variables: BTreeMap<String, Variable>,
    next_rank: u64,
    size: usize,
}

/// Variable, telle qu'on peut la remettre après une commande.
#[derive(Debug, Clone, Default)]
pub(crate) struct Variable {
    value: Option<Value>,
    /// Visible par les programmes lancés. Un nom peut être exporté avant d'avoir une valeur.
    is_exported: bool,
}

#[derive(Debug, Clone)]
struct Value {
    text: SharedText,
    /// Place dans la liste d'`env` : donnée à la première affectation, gardée par les suivantes.
    rank: u64,
}

impl Environment {
    /// Variables courtes d'un shell qui s'ouvre, toutes exportées.
    pub(super) fn exporting(variables: &[(&str, &str)]) -> Self {
        let mut environment = Self::default();
        for (name, value) in variables {
            environment.put(name, (*value).into());
            environment.mark_exported(name);
        }
        environment
    }

    pub(crate) fn get(&self, name: &str) -> Option<&SharedText> {
        let value = self.variables.get(name)?.value.as_ref()?;
        Some(&value.text)
    }

    pub(crate) fn set(
        &mut self,
        name: &str,
        value: impl Into<SharedText>,
    ) -> Result<(), LimitExceeded> {
        let value = value.into();
        self.make_room(name, value.len())?;
        self.put(name, value);
        Ok(())
    }

    /// Ajoute du texte à la fin d'une variable (`X+=…`), vide si elle n'existe pas, sans recopier ce qu'elle contient.
    pub(crate) fn append(&mut self, name: &str, text: &str) -> Result<(), LimitExceeded> {
        let previous = self.get(name).map_or(0, |value| value.len());
        self.make_room(name, previous + text.len())?;
        let Some(value) = self.variables.get_mut(name).and_then(|v| v.value.as_mut()) else {
            self.put(name, text.into());
            return Ok(());
        };
        value.text.push_str(text);
        self.size += text.len();
        Ok(())
    }

    /// Un nom exporté sans valeur occupe aussi de la place.
    pub(crate) fn export(&mut self, name: &str) -> Result<(), LimitExceeded> {
        if !self.variables.contains_key(name) {
            self.make_room(name, 0)?;
        }
        self.mark_exported(name);
        Ok(())
    }

    /// Exporte un nom sans valeur, dans un shell qui s'ouvre.
    pub(super) fn export_name(&mut self, name: &str) {
        self.mark_exported(name);
    }

    fn mark_exported(&mut self, name: &str) {
        if !self.variables.contains_key(name) {
            self.size += name.len();
        }
        let variable = self.variables.entry(name.to_owned()).or_default();
        variable.is_exported = true;
    }

    pub(crate) fn unset(&mut self, name: &str) {
        self.size -= self.size_of(name);
        self.variables.remove(name);
    }

    /// Variables exportées qui ont une valeur, de la plus ancienne à la plus récente : ce que reçoit un programme.
    pub(crate) fn exported(&self) -> Vec<(&str, &str)> {
        let mut exported: Vec<(&String, &Value)> = self
            .variables
            .iter()
            .filter(|(_, variable)| variable.is_exported)
            .filter_map(|(name, variable)| Some((name, variable.value.as_ref()?)))
            .collect();
        exported.sort_by_key(|(_, value)| value.rank);
        let pairs = exported.into_iter();
        pairs
            .map(|(name, value)| (name.as_str(), &*value.text))
            .collect()
    }

    /// Noms exportés, par ordre alphabétique, avec leur valeur s'ils en ont une.
    pub(crate) fn exported_names(&self) -> impl Iterator<Item = (&str, Option<&str>)> {
        let exported = self.variables.iter().filter(|(_, v)| v.is_exported);
        exported.map(|(name, variable)| {
            let value = variable.value.as_ref();
            (name.as_str(), value.map(|value| &*value.text))
        })
    }

    /// État d'une variable, à remettre par [`Environment::restore`].
    pub(crate) fn variable(&self, name: &str) -> Variable {
        self.variables.get(name).cloned().unwrap_or_default()
    }

    /// Remet une variable comme avant `X=1 commande`. Ce que la commande a retiré de l'export le reste.
    pub(crate) fn restore(&mut self, name: &str, previous: Variable) {
        let remains_exported =
            previous.is_exported && self.variables.get(name).is_some_and(|v| v.is_exported);
        match previous.value {
            Some(value) => self.put(name, value.text),
            None => self.unset(name),
        }
        if remains_exported {
            self.mark_exported(name);
        } else if let Some(variable) = self.variables.get_mut(name) {
            variable.is_exported = false;
        }
    }

    /// Vérifie que `name` peut prendre une valeur de `length` octets.
    fn make_room(&self, name: &str, length: usize) -> Result<(), LimitExceeded> {
        let size = self.size - self.size_of(name) + name.len() + length;
        if size > MAX_SIZE {
            return Err(SIZE_LIMIT);
        }
        Ok(())
    }

    fn put(&mut self, name: &str, text: SharedText) {
        self.size = self.size - self.size_of(name) + name.len() + text.len();
        let variable = self.variables.entry(name.to_owned()).or_default();
        let rank = variable.value.as_ref().map(|value| value.rank);
        let rank = rank.unwrap_or_else(|| {
            self.next_rank += 1;
            self.next_rank
        });
        variable.value = Some(Value { text, rank });
    }

    /// Place comptée pour une variable : son nom, et sa valeur si elle en a une ; 0 si elle n'existe pas.
    fn size_of(&self, name: &str) -> usize {
        let variable = self.variables.get(name);
        let value = variable.and_then(|variable| variable.value.as_ref());
        variable.map_or(0, |_| {
            name.len() + value.map_or(0, |value| value.text.len())
        })
    }
}
