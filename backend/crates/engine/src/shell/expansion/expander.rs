use std::mem;
use std::rc::Rc;

use super::arithmetic::evaluate;
use super::fields::{Field, Fields, Separators};
use super::parameters::{Operation, Parameter, Test, first_separator, joined, refusal, value_of};
use super::pattern_text::{Nature, PatternText};
use super::piece::Piece;
use super::removal::Removal;
use super::scope::ExpansionScope;
use super::tilde;
use crate::limits::cost;
use crate::shell::reading_work::cost_of_text;
use crate::shell::shared_text::{Marks, SharedText};
use crate::shell::stop::Stop;
use crate::shell::syntax::{Expansion, is_name, parse_operand};

/// Remplace les paramètres, substitutions et calculs d'un mot par leur valeur.
///
/// `${X:-${Y:-…}}` s'imbrique à volonté : ce qui reste à faire est dans une pile, jamais dans des appels récursifs.
pub(super) struct Expander<'s> {
    scope: &'s mut dyn ExpansionScope,
    /// La prochaine tâche est la dernière.
    tasks: Vec<Task>,
    fields: Fields,
    /// Mots en attente pendant qu'un opérande (`${X:=mot}`, `$((…))`) se développe à part.
    outer_fields: Vec<Fields>,
}

enum Task {
    Add {
        piece: Piece,
        /// Texte de `${X:-mot}` : découpé selon `IFS`, même tapé tel quel.
        splits_literals: bool,
    },
    /// L'opérande est développé : en faire une valeur.
    Finish(Operand),
}

/// À quoi sert un texte développé à part.
enum Operand {
    /// `${X:=mot}`
    Assigned { name: String, is_quoted: bool },
    /// `${X:?mot}`
    Message { name: String },
    /// `${X#motif}` : la valeur est lue avant que le motif soit développé.
    Pattern {
        value: SharedText,
        removal: Removal,
        is_quoted: bool,
    },
    /// `$((…))`
    Expression { is_quoted: bool },
}

impl<'s> Expander<'s> {
    pub(super) fn new(scope: &'s mut dyn ExpansionScope) -> Self {
        Self {
            scope,
            tasks: Vec::new(),
            fields: Fields::text(),
            outer_fields: Vec::new(),
        }
    }

    /// Développe un mot et le découpe selon `IFS`.
    pub(super) fn split(mut self, pieces: Vec<Piece>) -> Result<Vec<Field>, Stop> {
        self.fields = Fields::split_on(self.separators()?);
        self.run(pieces)?;
        Ok(self.fields.finish()?)
    }

    /// Développe un texte sans le découper.
    pub(super) fn join(mut self, pieces: Vec<Piece>) -> Result<SharedText, Stop> {
        self.run(pieces)?;
        Ok(self.fields.into_text())
    }

    fn run(&mut self, pieces: Vec<Piece>) -> Result<(), Stop> {
        self.schedule(pieces, false);
        while let Some(task) = self.tasks.pop() {
            match task {
                Task::Add {
                    piece: Piece::Literal(text),
                    splits_literals: true,
                } => self.add_split(&text, Nature::Open)?,
                Task::Add { piece, .. } => self.add_piece(piece)?,
                Task::Finish(operand) => self.finish_operand(operand)?,
            }
        }
        Ok(())
    }

    fn schedule(&mut self, pieces: Vec<Piece>, splits_literals: bool) {
        let tasks = pieces.into_iter().rev().map(|piece| Task::Add {
            piece,
            splits_literals,
        });
        self.tasks.extend(tasks);
    }

    fn add_piece(&mut self, piece: Piece) -> Result<(), Stop> {
        let (expansion, is_quoted) = match piece {
            Piece::Literal(text) => return self.add_text(&text, Nature::Open),
            Piece::Protected(text) => return self.add_text(&text, Nature::Protected),
            Piece::Directory(path) => return self.add_shared(&path, true),
            Piece::Expansion {
                expansion,
                is_quoted,
            } => (expansion, is_quoted),
        };
        match expansion {
            Expansion::Variable(name) => self.add_parameter(&name, is_quoted),
            Expansion::Parameter(text) => {
                let parameter = Parameter::read(&text)?;
                self.add_operation(parameter, is_quoted)
            }
            Expansion::Command(source) => {
                let output = self.scope.substitute(&source)?;
                self.add_shared(&output, is_quoted)
            }
            Expansion::Arithmetic(text) => {
                let pieces = self.operand(&text, true)?;
                self.expand_apart(pieces, Operand::Expression { is_quoted });
                Ok(())
            }
        }
    }

    fn add_operation(&mut self, parameter: Parameter<'_>, is_quoted: bool) -> Result<(), Stop> {
        let Parameter { name, operation } = parameter;
        if Parameter::is_all(name) && operation.joins_parameters() {
            self.charge_parameters()?;
        }
        match operation {
            Operation::Value => self.add_parameter(name, is_quoted),
            Operation::Length => {
                let length = if Parameter::is_all(name) {
                    self.scope.parameters().positional().len() as u64
                } else {
                    let value = value_of(name, self.scope)?;
                    value.map_or(0, |value| value.characters())
                };
                self.add_number(length, is_quoted)
            }
            Operation::Test {
                test,
                rejects_empty,
                word,
            } => {
                let value = value_of(name, self.scope)?;
                let is_missing = value.is_none_or(|value| rejects_empty && value.is_empty());
                match (test, is_missing) {
                    (Test::Alternative, true) => Ok(()),
                    (Test::Default, true) | (Test::Alternative, false) => {
                        let pieces = tilde::expand(self.operand(word, is_quoted)?, self.scope);
                        self.schedule(pieces, true);
                        Ok(())
                    }
                    (_, false) => self.add_parameter(name, is_quoted),
                    (Test::Assign, true) => self.assign(name, word, is_quoted),
                    (Test::Require, true) => self.refuse(name, word, is_quoted),
                }
            }
            Operation::Remove { removal, pattern } => {
                let value = value_of(name, self.scope)?.unwrap_or_default();
                let pieces = self.operand(pattern, false)?;
                self.expand_apart(
                    pieces,
                    Operand::Pattern {
                        value,
                        removal,
                        is_quoted,
                    },
                );
                Ok(())
            }
            Operation::Refused { text, is_bash_form } => {
                Err(refusal(name, text, is_bash_form, self.scope))
            }
        }
    }

    fn assign(&mut self, name: &str, word: &str, is_quoted: bool) -> Result<(), Stop> {
        if !is_name(name) {
            let message = format!("bash: ${name}: cannot assign in this way");
            return Err(Stop::expansion(message));
        }
        let pieces = tilde::expand(self.operand(word, is_quoted)?, self.scope);
        let name = name.to_owned();
        self.expand_apart(pieces, Operand::Assigned { name, is_quoted });
        Ok(())
    }

    fn refuse(&mut self, name: &str, word: &str, is_quoted: bool) -> Result<(), Stop> {
        if word.is_empty() {
            return Err(missing(name, "parameter null or not set"));
        }
        let pieces = tilde::expand(self.operand(word, is_quoted)?, self.scope);
        let name = name.to_owned();
        self.expand_apart(pieces, Operand::Message { name });
        Ok(())
    }

    /// Morceaux de l'opérande d'un `${…}` ou d'un `$((…))`.
    fn operand(&mut self, text: &str, is_quoted: bool) -> Result<Vec<Piece>, Stop> {
        self.scope.charge(2 * text.chars().count() as u64)?;
        let work = &mut self.scope.work().reading;
        work.add(cost_of_text(text))?;
        Ok(Piece::read_all(&parse_operand(text, is_quoted)?, work)?)
    }

    /// Développe des morceaux hors du mot en cours, puis `then` en fait une valeur.
    fn expand_apart(&mut self, pieces: Vec<Piece>, then: Operand) {
        let apart = match then {
            Operand::Pattern { .. } => Fields::pattern(),
            _ => Fields::text(),
        };
        let waiting = mem::replace(&mut self.fields, apart);
        self.outer_fields.push(waiting);
        self.tasks.push(Task::Finish(then));
        self.schedule(pieces, false);
    }

    fn finish_operand(&mut self, operand: Operand) -> Result<(), Stop> {
        let waiting = self.outer_fields.pop().unwrap_or_else(Fields::text);
        let developed = mem::replace(&mut self.fields, waiting);
        match operand {
            Operand::Assigned { name, is_quoted } => {
                let value = developed.into_text();
                self.scope.set_variable(&name, value.clone())?;
                self.add_shared(&value, is_quoted)
            }
            Operand::Message { name } => Err(missing(&name, &developed.into_text())),
            Operand::Pattern {
                value,
                removal,
                is_quoted,
            } => {
                let pattern = developed.into_pattern();
                self.scope.charge(removal.cost(&value, &pattern))?;
                let rest = self.remove(removal, &value, &pattern)?;
                if pattern.has_wildcard() {
                    self.scope
                        .charge(removal.cost_of_search(&value, &pattern, rest))?;
                }
                if rest.len() == value.len() {
                    return self.add_shared(&value, is_quoted);
                }
                if !is_quoted && !self.fields.ignores_marks() {
                    // La valeur garde ce qu'on y trouve : ce qui en reste n'est pas relu à chaque emploi.
                    self.read_marks(&value)?;
                }
                self.scope.charge(cost::measured(rest.len()))?;
                let rest = removal.shared_rest(&value, rest);
                self.add_shared(&rest, is_quoted)
            }
            Operand::Expression { is_quoted } => {
                let result = self.evaluate(&developed.into_text())?;
                self.add_number(result, is_quoted)
            }
        }
    }

    fn remove<'v>(
        &mut self,
        removal: Removal,
        value: &'v str,
        pattern: &PatternText,
    ) -> Result<&'v str, Stop> {
        // Le compteur sort du shell le temps du calcul, qui interroge aussi le shell.
        let mut work = mem::take(&mut self.scope.work().patterns);
        let scope = &*self.scope;
        let rest = removal.apply(value, pattern, &mut work, &|| scope.check_budget());
        self.scope.work().patterns = work;
        rest
    }

    fn evaluate(&mut self, expression: &str) -> Result<i64, Stop> {
        let mut work = mem::take(&mut self.scope.work().arithmetic);
        let scope = &*self.scope;
        let result = evaluate(expression, &|name| value_of(name, scope), &mut work);
        self.scope.work().arithmetic = work;
        result
    }

    /// `$X`, `$?`… ; pour `$@` et `$*`, chaque paramètre positionnel.
    fn add_parameter(&mut self, name: &str, is_quoted: bool) -> Result<(), Stop> {
        if !Parameter::is_all(name) {
            let value = value_of(name, self.scope)?.unwrap_or_default();
            return self.add_shared(&value, is_quoted);
        }
        let parameters = self.scope.parameters().positional().to_vec();
        if is_quoted && name == "*" {
            self.charge_parameters()?;
            let text = joined(&parameters, &first_separator(self.scope));
            return self.add_text(&text, Nature::Protected);
        }
        if self.fields.ignores_marks() {
            // Rien ne les sépare : les ajouter un à un prendrait dix fois plus de temps.
            self.charge_parameters()?;
            return self.add_text(&joined(&parameters, " "), Nature::Plain);
        }
        for (index, parameter) in parameters.iter().enumerate() {
            if index > 0 {
                self.fields.separate(is_quoted, self.scope.production())?;
            }
            self.add_shared(parameter, is_quoted)?;
        }
        Ok(())
    }

    /// Compte la copie de `$@` ou de `$*` en un seul texte, avant de la faire.
    fn charge_parameters(&mut self) -> Result<(), Stop> {
        let parameters = self.scope.parameters().positional().iter();
        let work = parameters
            .map(|parameter| 1 + cost::copied(parameter.len()))
            .sum();
        self.scope.charge(work)
    }

    /// Ajoute la valeur d'un paramètre, dont la longueur est connue. Hors guillemets, une valeur sans blanc reste aussi d'un
    /// seul tenant : elle n'est pas relue à chaque emploi.
    fn add_shared(&mut self, value: &SharedText, is_quoted: bool) -> Result<(), Stop> {
        let mut nature = Nature::Protected;
        if !is_quoted && !self.fields.ignores_marks() {
            let marks = self.read_marks(value)?;
            let (whole, part) = if marks.has_wildcard {
                (Nature::Wild, Nature::Open)
            } else {
                (Nature::Plain, Nature::Plain)
            };
            if value.is_empty() || !self.fields.keeps_whole(marks.has_blank) {
                return self.add_split(value, part);
            }
            nature = whole;
        }
        self.scope
            .charge(cost::copied(self.fields.copied_by(value)))?;
        let production = self.scope.production();
        Ok(self.fields.add_whole(value, nature, production)?)
    }

    /// Blancs et jokers d'une valeur, cherchés la première fois.
    fn read_marks(&mut self, value: &SharedText) -> Result<Marks, Stop> {
        self.scope.charge(cost::searched(value.unread()))?;
        Ok(value.marks())
    }

    /// Ajoute un nombre qui vient d'être calculé.
    fn add_number(&mut self, value: impl ToString, is_quoted: bool) -> Result<(), Stop> {
        self.add_shared(&value.to_string().into(), is_quoted)
    }

    fn add_split(&mut self, value: &str, nature: Nature) -> Result<(), Stop> {
        let split = self.fields.cost_of_split(value);
        let copied = cost::measured(value.len()) + cost::copied(self.fields.uncopied());
        self.scope
            .charge(split + copied + cost_of_search(value, nature))?;
        Ok(self
            .fields
            .add_split(value, nature, self.scope.production())?)
    }

    fn add_text(&mut self, text: &str, nature: Nature) -> Result<(), Stop> {
        let copied = cost::measured(text.len()) + cost::copied(self.fields.uncopied());
        self.scope.charge(copied + cost_of_search(text, nature))?;
        let production = self.scope.production();
        Ok(self.fields.add(text, nature, production)?)
    }

    /// Séparateurs d'`IFS`, relus seulement si elle a changé.
    fn separators(&mut self) -> Result<Rc<Separators>, Stop> {
        let written = self.scope.variable("IFS").cloned();
        let known = &self.scope.work().separators;
        if let Some(separators) = known
            && separators.are_from(written.as_ref())
        {
            return Ok(Rc::clone(separators));
        }
        let length = written.as_ref().map_or(0, |written| written.len());
        self.scope.charge(length as u64)?;
        let separators = Rc::new(Separators::new(written.as_ref()));
        self.scope.work().separators = Some(Rc::clone(&separators));
        Ok(separators)
    }
}

/// Travail d'y chercher un joker, s'il peut y en avoir.
fn cost_of_search(text: &str, nature: Nature) -> u64 {
    if nature == Nature::Open {
        cost::searched(text.len())
    } else {
        0
    }
}

fn missing(name: &str, message: &str) -> Stop {
    Stop::expansion(format!("bash: {name}: {message}"))
}
