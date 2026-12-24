use std::collections::BTreeMap;
use std::ops::Bound::{Excluded, Unbounded};
use std::rc::Rc;

use crate::limits::{LimitExceeded, cost};
use crate::shell::SharedText;
use crate::text::common_length;

/// Place des variables de tous les shells ouverts l'un dans l'autre, en octets.
const MAX_SIZE: usize = 16 * 1024 * 1024;
const SIZE_LIMIT: LimitExceeded =
    LimitExceeded::new("nombre d'octets occupés par les variables", MAX_SIZE as u64);
/// Place d'une variable en mémoire, en plus de son nom et de sa valeur : des millions de variables vides en occupent
/// beaucoup aussi.
const ENTRY_SIZE: usize = 128;
/// Travail de copier une variable pour un sous-shell, en caractères : son texte est partagé.
const VARIABLE_COST: u64 = 5;
/// Octets d'un début commun à deux noms qui se comparent d'un trait.
const SHORT_BEGINNING: usize = 32;

/// Variables d'un shell.
///
/// Un sous-shell copie celles du shell qui l'attend sans recopier leur texte. Sa place comprend celle de ce shell, dont
/// rien ne se libère avant son retour : 63 sous-shells imbriqués se partagent donc une seule borne.
#[derive(Debug, Default)]
pub struct Environment {
    variables: BTreeMap<Rc<str>, Variable>,
    next_rank: u64,
    /// Place de ce shell et de ceux qui attendent sa fin.
    size: usize,
    /// Plus long début commun à deux noms, en octets : une recherche le relit à chaque comparaison.
    common: usize,
}

#[derive(Debug, Clone, Default)]
struct Variable {
    value: Option<Value>,
    /// Visible par les programmes lancés. Un nom peut être exporté avant d'avoir une valeur.
    is_exported: bool,
    /// Le nom est aussi gardé ailleurs : par un shell qui attend, ou dans une variable mise de côté.
    is_name_shared: bool,
}

#[derive(Debug, Clone)]
struct Value {
    text: SharedText,
    /// Place dans la liste d'`env` : donnée à la première affectation, gardée par les suivantes.
    rank: u64,
    /// Le texte est aussi gardé ailleurs : le remplacer ici ne libère rien.
    is_shared: bool,
}

/// Variable mise de côté le temps d'une commande (`X=1 commande`). Son texte garde sa place entre-temps : la remettre
/// ne demande rien de plus.
#[derive(Debug)]
pub(crate) struct SavedVariable {
    name: Rc<str>,
    previous: Option<Variable>,
    /// Place occupée par cette mise de côté elle-même.
    size: usize,
}

impl Value {
    /// Octets libérés si la valeur disparaît d'ici.
    fn size(&self) -> usize {
        if self.is_shared { 0 } else { self.text.len() }
    }
}

impl Variable {
    /// Octets libérés si la variable disparaît d'ici.
    fn size(&self, name: &str) -> usize {
        let name = if self.is_name_shared { 0 } else { name.len() };
        ENTRY_SIZE + name + self.value_size()
    }

    fn value_size(&self) -> usize {
        self.value.as_ref().map_or(0, Value::size)
    }

    /// La même, dont le nom et la valeur sont gardés à deux endroits.
    fn shared(&self) -> Self {
        let mut shared = self.clone();
        shared.share();
        shared
    }

    fn share(&mut self) {
        self.is_name_shared = true;
        if let Some(value) = &mut self.value {
            value.is_shared = true;
        }
    }
}

/// Copie pour un sous-shell, que ce shell attend.
impl Clone for Environment {
    fn clone(&self) -> Self {
        let mut variables = self.variables.clone();
        variables.values_mut().for_each(Variable::share);
        Self {
            variables,
            next_rank: self.next_rank,
            size: self.size + self.variables.len() * ENTRY_SIZE,
            common: self.common,
        }
    }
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

    /// Les mêmes variables, pour un shell ouvert depuis celui de `waiting`, qui attend sa fin.
    pub(super) fn awaited_by(mut self, waiting: &Self) -> Result<Self, LimitExceeded> {
        waiting.check_room(self.size)?;
        self.size += waiting.size;
        Ok(self)
    }

    /// Les mêmes variables, à l'identique : `clone` compte la place d'une copie pour un sous-shell.
    pub(super) fn separate(&self) -> Self {
        Self {
            variables: self.variables.clone(),
            ..*self
        }
    }

    /// Valeurs de toutes les variables.
    pub(super) fn texts(&self) -> impl Iterator<Item = &SharedText> {
        let values = self.variables.values();
        values.filter_map(|variable| variable.value.as_ref().map(|value| &value.text))
    }

    /// Copie des variables exportées, pour un programme que ce shell attend.
    pub(super) fn for_child(&self) -> Result<Self, LimitExceeded> {
        self.check_copy()?;
        let exported = self.variables.iter().filter(|(_, v)| v.is_exported);
        let variables: BTreeMap<_, _> = exported
            .map(|(name, variable)| (Rc::clone(name), variable.shared()))
            .collect();
        Ok(Self {
            size: self.size + variables.len() * ENTRY_SIZE,
            next_rank: self.next_rank,
            common: self.common,
            variables,
        })
    }

    /// Travail de copier toutes les variables, sans leur texte : voir
    /// [`LineWork::charge_uncounted`](crate::limits::LineWork::charge_uncounted).
    pub(crate) fn cost_of_copy(&self) -> u64 {
        self.variables.len() as u64 * VARIABLE_COST
    }

    /// Travail de chercher un nom une fois, en caractères.
    pub(crate) fn cost_of_search(&self, name: &str) -> u64 {
        let halvings = self.variables.len().checked_ilog2().unwrap_or(0);
        // Un nœud de l'arbre est parcouru nom par nom : une moitié de comparaisons de plus.
        let comparisons = u64::from(halvings * 3 / 2);
        cost::measured(name.len()) + comparisons * cost::searched(self.common.min(name.len()))
    }

    /// Vérifie qu'un sous-shell peut recevoir une copie (`clone`).
    pub(super) fn check_copy(&self) -> Result<(), LimitExceeded> {
        self.check_room(self.variables.len() * ENTRY_SIZE)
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
        let known = self.variables.get(name).map(Variable::value_size);
        let entry = known.map_or_else(|| Variable::default().size(name), |_| 0);
        self.check_room((entry + value.len()).saturating_sub(known.unwrap_or(0)))?;
        self.put(name, value);
        Ok(())
    }

    /// Ajoute du texte à la fin d'une variable (`X+=…`), vide si elle n'existe pas. Ce qu'elle contient n'est recopié que
    /// si un autre shell le garde.
    pub(crate) fn append(&mut self, name: &str, text: &SharedText) -> Result<(), LimitExceeded> {
        let variable = self.variables.get(name);
        let Some(value) = variable.and_then(|variable| variable.value.as_ref()) else {
            return self.set(name, text.clone());
        };
        let recopied = if value.is_shared { value.text.len() } else { 0 };
        let added = recopied + text.len();
        self.check_room(added)?;
        if let Some(value) = self.variables.get_mut(name).and_then(|v| v.value.as_mut()) {
            value.text.push(text);
            value.is_shared = false;
            self.size += added;
        }
        Ok(())
    }

    /// Un nom exporté sans valeur occupe aussi de la place.
    pub(crate) fn export(&mut self, name: &str) -> Result<(), LimitExceeded> {
        if let Some(variable) = self.variables.get_mut(name) {
            variable.is_exported = true;
            return Ok(());
        }
        self.check_room(Variable::default().size(name))?;
        self.mark_exported(name);
        Ok(())
    }

    /// Exporte un nom sans valeur, dans un shell qui s'ouvre.
    pub(super) fn export_name(&mut self, name: &str) {
        self.mark_exported(name);
    }

    pub(crate) fn unset(&mut self, name: &str) {
        self.remove(name);
    }

    /// Variables exportées qui ont une valeur, de la plus ancienne à la plus récente : ce que reçoit un programme.
    pub(crate) fn exported(&self) -> Vec<(&str, &str)> {
        let mut exported: Vec<(&str, &Value)> = self
            .variables
            .iter()
            .filter(|(_, variable)| variable.is_exported)
            .filter_map(|(name, variable)| Some((&**name, variable.value.as_ref()?)))
            .collect();
        exported.sort_by_key(|(_, value)| value.rank);
        let pairs = exported.into_iter();
        pairs.map(|(name, value)| (name, &*value.text)).collect()
    }

    /// Noms exportés, par ordre alphabétique, avec leur valeur s'ils en ont une.
    pub(crate) fn exported_names(&self) -> impl Iterator<Item = (&str, Option<&str>)> {
        let exported = self.variables.iter().filter(|(_, v)| v.is_exported);
        exported.map(|(name, variable)| {
            let value = variable.value.as_ref();
            (&**name, value.map(|value| &*value.text))
        })
    }

    /// Met de côté l'état d'une variable, à remettre par [`Environment::restore`].
    pub(crate) fn save(&mut self, name: &str) -> Result<SavedVariable, LimitExceeded> {
        let known = self.variables.get_key_value(name);
        let known = known.map(|(name, variable)| (Rc::clone(name), variable.clone()));
        let size = ENTRY_SIZE + if known.is_some() { 0 } else { name.len() };
        self.check_room(size)?;
        self.size += size;
        let (name, previous) = match known {
            Some((name, variable)) => {
                self.variables.get_mut(&name).map(Variable::share);
                (name, Some(variable))
            }
            None => (name.into(), None),
        };
        Ok(SavedVariable {
            name,
            previous,
            size,
        })
    }

    /// Remet une variable comme avant `X=1 commande`. Ce que la commande a retiré de l'export le reste.
    pub(crate) fn restore(&mut self, saved: SavedVariable) {
        let current = self.remove(&saved.name);
        self.size -= saved.size;
        let Some(mut variable) = saved.previous else {
            return;
        };
        variable.is_exported &= current.as_ref().is_some_and(|v| v.is_exported);
        if let Some(value) = &mut variable.value {
            let rank = current.and_then(|current| Some(current.value?.rank));
            value.rank = rank.unwrap_or_else(|| self.new_rank());
        } else if !variable.is_exported {
            // Ni valeur ni export : la variable n'existe plus, et son nom rend sa place.
            self.size -= variable.size(&saved.name) - ENTRY_SIZE;
            return;
        }
        self.size += ENTRY_SIZE;
        self.variables.insert(saved.name, variable);
    }

    fn check_room(&self, added: usize) -> Result<(), LimitExceeded> {
        if self.size + added > MAX_SIZE {
            return Err(SIZE_LIMIT);
        }
        Ok(())
    }

    fn mark_exported(&mut self, name: &str) {
        if let Some(variable) = self.variables.get_mut(name) {
            variable.is_exported = true;
            return;
        }
        self.insert(
            name,
            Variable {
                is_exported: true,
                ..Variable::default()
            },
        );
    }

    fn put(&mut self, name: &str, text: SharedText) {
        let mut value = Value {
            text,
            rank: self.next_rank + 1,
            is_shared: false,
        };
        self.size += value.size();
        let Some(variable) = self.variables.get_mut(name) else {
            self.new_rank();
            let variable = Variable {
                value: Some(value),
                ..Variable::default()
            };
            self.size -= variable.value_size();
            self.insert(name, variable);
            return;
        };
        self.size -= variable.value_size();
        if let Some(previous) = &variable.value {
            value.rank = previous.rank;
        } else {
            self.next_rank = value.rank;
        }
        variable.value = Some(value);
    }

    /// Ajoute une variable dont le nom n'existe pas encore.
    fn insert(&mut self, name: &str, variable: Variable) {
        self.size += variable.size(name);
        if name.len() > SHORT_BEGINNING {
            let before = self
                .variables
                .range::<str, _>((Unbounded, Excluded(name)))
                .next_back();
            let after = self
                .variables
                .range::<str, _>((Excluded(name), Unbounded))
                .next();
            for (neighbor, _) in before.into_iter().chain(after) {
                self.common = self.common.max(common_length(neighbor, name));
            }
        }
        self.variables.insert(name.into(), variable);
    }

    fn remove(&mut self, name: &str) -> Option<Variable> {
        let removed = self.variables.remove(name)?;
        self.size -= removed.size(name);
        Some(removed)
    }

    fn new_rank(&mut self) -> u64 {
        self.next_rank += 1;
        self.next_rank
    }
}
