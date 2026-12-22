use std::mem;
use std::rc::Rc;

use super::arithmetic::evaluate;
use super::fields::{Field, Fields, Separators};
use super::parameters::{Operation, Parameter, Test, value_of};
use super::pattern_text::PatternText;
use super::piece::Piece;
use super::removal::Removal;
use super::scope::ExpansionScope;
use super::tilde;
use crate::shell::SharedText;
use crate::shell::reading_work::cost_of_text;
use crate::shell::stop::Stop;
use crate::shell::syntax::{Expansion, is_name, parse_operand};

/// Séparateurs quand `IFS` n'est pas définie.
const DEFAULT_SEPARATORS: &str = " \t\n";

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
            fields: Fields::unsplit(),
            outer_fields: Vec::new(),
        }
    }

    /// Développe un mot et le découpe selon `IFS`.
    pub(super) fn split(mut self, pieces: Vec<Piece>) -> Result<Vec<Field>, Stop> {
        self.fields = Fields::split_on(self.separators());
        self.run(pieces)?;
        Ok(self.fields.finish()?)
    }

    /// Développe un texte sans le découper.
    pub(super) fn join(mut self, pieces: Vec<Piece>) -> Result<String, Stop> {
        self.run(pieces)?;
        Ok(self.fields.into_text().text())
    }

    fn run(&mut self, pieces: Vec<Piece>) -> Result<(), Stop> {
        self.schedule(pieces, false);
        while let Some(task) = self.tasks.pop() {
            match task {
                Task::Add {
                    piece: Piece::Literal(text),
                    splits_literals: true,
                } => self.add_value(&text, false)?,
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
            Piece::Literal(text) => return self.add_text(&text, false),
            Piece::Protected(text) => return self.add_text(&text, true),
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
                self.add_value(&output, is_quoted)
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
        match operation {
            Operation::Value => self.add_parameter(name, is_quoted),
            Operation::Length => {
                let length = if Parameter::is_all(name) {
                    self.scope.parameters().positional().len()
                } else {
                    let value = value_of(name, self.scope)?;
                    value.map_or(0, |value| value.chars().count())
                };
                self.add_value(&length.to_string(), is_quoted)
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
        let work = &mut self.scope.work().reading;
        work.add(cost_of_text(text))?;
        Ok(Piece::read_all(&parse_operand(text, is_quoted)?, work)?)
    }

    /// Développe des morceaux hors du mot en cours, puis `then` en fait une valeur.
    fn expand_apart(&mut self, pieces: Vec<Piece>, then: Operand) {
        let waiting = mem::replace(&mut self.fields, Fields::unsplit());
        self.outer_fields.push(waiting);
        self.tasks.push(Task::Finish(then));
        self.schedule(pieces, false);
    }

    fn finish_operand(&mut self, operand: Operand) -> Result<(), Stop> {
        let waiting = self.outer_fields.pop().unwrap_or_else(Fields::unsplit);
        let text = mem::replace(&mut self.fields, waiting).into_text();
        match operand {
            Operand::Assigned { name, is_quoted } => {
                let value = SharedText::from(text.into_text());
                self.scope.set_variable(&name, value.clone())?;
                self.add_shared(&value, is_quoted)
            }
            Operand::Message { name } => Err(missing(&name, &text.text())),
            Operand::Pattern {
                value,
                removal,
                is_quoted,
            } => {
                let rest = self.remove(removal, &value, &text)?;
                self.add_value(rest, is_quoted)
            }
            Operand::Expression { is_quoted } => {
                let result = self.evaluate(&text.text())?;
                self.add_value(&result.to_string(), is_quoted)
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
            let separators = self.scope.variable("IFS");
            let separator = separators.map_or(" ".to_owned(), |separators| {
                separators.chars().take(1).collect()
            });
            return self.add_text(&parameters.join(&separator), true);
        }
        for (index, parameter) in parameters.iter().enumerate() {
            if index > 0 {
                self.fields.separate(is_quoted, self.scope.production())?;
            }
            self.add_value(parameter, is_quoted)?;
        }
        Ok(())
    }

    /// Ajoute la valeur d'un paramètre, dont la longueur est connue.
    fn add_shared(&mut self, value: &SharedText, is_quoted: bool) -> Result<(), Stop> {
        if !is_quoted {
            return self.add_value(value, false);
        }
        let production = self.scope.production();
        Ok(self
            .fields
            .add_counted(value, value.characters(), true, production)?)
    }

    /// Ajoute une valeur : entière entre guillemets, découpée sinon.
    fn add_value(&mut self, value: &str, is_quoted: bool) -> Result<(), Stop> {
        if is_quoted {
            return self.add_text(value, true);
        }
        Ok(self.fields.add_split(value, self.scope.production())?)
    }

    fn add_text(&mut self, text: &str, is_protected: bool) -> Result<(), Stop> {
        let production = self.scope.production();
        Ok(self.fields.add(text, is_protected, production)?)
    }

    /// Séparateurs d'`IFS`, relus seulement si elle a changé.
    fn separators(&mut self) -> Rc<Separators> {
        let written = self.scope.variable("IFS").cloned();
        let written = written.unwrap_or_else(|| DEFAULT_SEPARATORS.into());
        let known = &mut self.scope.work().separators;
        match known {
            Some(separators) if separators.are_from(&written) => Rc::clone(separators),
            _ => Rc::clone(known.insert(Rc::new(Separators::new(written)))),
        }
    }
}

fn missing(name: &str, message: &str) -> Stop {
    Stop::expansion(format!("bash: {name}: {message}"))
}
