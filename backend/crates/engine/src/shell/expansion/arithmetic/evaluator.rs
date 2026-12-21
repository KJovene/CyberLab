use std::borrow::Cow;

use super::error::ArithmeticError;
use super::parser::parse;
use super::tree::{Binary, Node, NodeId, Tree, UnaryOperator};
use crate::shell::limit::LimitExceeded;
use crate::text::trim;

/// Variables qui se citent les unes les autres, comme bash.
const MAX_REFERENCES: usize = 16;
/// Caractères d'une expression, ou de la valeur d'une variable qu'elle cite.
const MAX_LENGTH: usize = 4096;
/// Calculs ouverts les uns dans les autres, variables comprises.
const MAX_DEPTH: usize = 256;
/// Travail d'une expression : un caractère analysé compte pour un, à chaque fois qu'il l'est. Des variables qui
/// s'additionnent les unes les autres (`C=B+B`, `B=A+A`…) ne peuvent donc pas le multiplier.
const MAX_WORK: usize = 65_536;
/// Travail de toutes les expressions d'une ligne tapée.
const MAX_LINE_WORK: usize = 1024 * 1024;

const LENGTH_LIMIT: LimitExceeded =
    LimitExceeded::new("nombre de caractères d'une expression $((…))", MAX_LENGTH);
const DEPTH_LIMIT: LimitExceeded = LimitExceeded::new(
    "niveau d'imbrication de l'évaluation d'une expression $((…)) (variables comprises)",
    MAX_DEPTH,
);
const WORK_LIMIT: LimitExceeded = LimitExceeded::new(
    "travail d'évaluation d'une expression $((…)) (caractères analysés, variables comprises)",
    MAX_WORK,
);
const LINE_WORK_LIMIT: LimitExceeded = LimitExceeded::new(
    "travail d'évaluation des expressions $((…)) d'une ligne",
    MAX_LINE_WORK,
);

/// Travail déjà fait par les expressions de la ligne tapée en cours, toutes commandes comprises.
#[derive(Debug, Default)]
pub(crate) struct ArithmeticWork {
    line: usize,
}

/// Donne la valeur d'une variable, ou `None` si elle n'existe pas. L'erreur est celle d'une variable que le shell
/// refuse de lire (`$RANDOM`).
pub(crate) type Variables<'v, E> = dyn Fn(&str) -> Result<Option<Cow<'v, str>>, E> + 'v;

/// Évalue `expression`. La valeur d'une variable est elle-même une expression ; une variable absente vaut zéro.
pub(crate) fn evaluate<'v, E: From<ArithmeticError>>(
    expression: &str,
    variables: &Variables<'v, E>,
    work: &mut ArithmeticWork,
) -> Result<i64, E> {
    let mut evaluator = Evaluator {
        variables,
        line_work: work,
        work: 0,
    };
    evaluator.expression(expression, Level::default())
}

struct Evaluator<'w, 'v, E> {
    variables: &'w Variables<'v, E>,
    line_work: &'w mut ArithmeticWork,
    work: usize,
}

/// Place d'une expression dans l'évaluation.
#[derive(Debug, Clone, Copy, Default)]
struct Level {
    /// Variables en cours d'évaluation.
    references: usize,
    /// Calculs qui attendent son résultat.
    depth: usize,
}

/// Ce qui reste à faire, la dernière tâche en premier. Toutes sauf `Evaluate` reçoivent la valeur qui vient d'être
/// calculée.
enum Task {
    Evaluate {
        node: NodeId,
        depth: usize,
    },
    ApplySign(UnaryOperator),
    /// L'opérande gauche est connu.
    EvaluateRight {
        operation: Binary,
        depth: usize,
    },
    ApplyOperation {
        operation: Binary,
        left: i64,
    },
    /// La condition est connue.
    Choose {
        accepted: NodeId,
        refused: NodeId,
        depth: usize,
    },
}

impl<E: From<ArithmeticError>> Evaluator<'_, '_, E> {
    fn expression(&mut self, text: &str, level: Level) -> Result<i64, E> {
        self.spend(length(text)? + 1)?;
        let (tree, root) = parse(text)?;
        let mut value = 0;
        // Pile explicite : seules les variables, peu nombreuses, sont évaluées par récursion.
        let mut tasks = vec![Task::Evaluate {
            node: root,
            depth: level.depth + 1,
        }];
        while let Some(task) = tasks.pop() {
            match task {
                Task::Evaluate { depth, .. } if depth > MAX_DEPTH => {
                    return Err(ArithmeticError::from(DEPTH_LIMIT).into());
                }
                Task::Evaluate { node, depth } => match tree.node(node) {
                    Node::Number(number) => value = number,
                    Node::Variable(name) => {
                        value = self.variable(name, Level { depth, ..level })?;
                    }
                    node => node.plan(&tree, depth, &mut tasks),
                },
                Task::ApplySign(operator) => value = operator.apply(value),
                Task::EvaluateRight { operation, depth } => {
                    if let Some(known) = operation.operator.value_from_left(value) {
                        value = known;
                    } else {
                        tasks.push(Task::ApplyOperation {
                            operation,
                            left: value,
                        });
                        tasks.push(Task::Evaluate {
                            node: operation.right,
                            depth,
                        });
                    }
                }
                Task::ApplyOperation { operation, left } => {
                    value = operation.apply(left, value, text)?;
                }
                Task::Choose {
                    accepted,
                    refused,
                    depth,
                } => tasks.push(Task::Evaluate {
                    node: if value == 0 { refused } else { accepted },
                    depth,
                }),
            }
        }
        Ok(value)
    }

    fn variable(&mut self, name: &str, level: Level) -> Result<i64, E> {
        let value = (self.variables)(name)?.unwrap_or_default();
        let written = trim(&value);
        // Les espaces retirés ont aussi été parcourus.
        self.spend(length(&value)? - written.chars().count())?;
        if written.is_empty() {
            self.spend(1)?;
            return Ok(0);
        }
        if level.references == MAX_REFERENCES {
            return Err(ArithmeticError::TooManyReferences(written.to_owned()).into());
        }
        let references = level.references + 1;
        self.expression(
            written,
            Level {
                references,
                ..level
            },
        )
    }

    fn spend(&mut self, work: usize) -> Result<(), E> {
        self.work += work;
        if self.work > MAX_WORK {
            return Err(ArithmeticError::from(WORK_LIMIT).into());
        }
        self.line_work.line += work;
        if self.line_work.line > MAX_LINE_WORK {
            return Err(ArithmeticError::from(LINE_WORK_LIMIT).into());
        }
        Ok(())
    }
}

/// Nombre de caractères de `text`, compté seulement jusqu'à la limite.
fn length(text: &str) -> Result<usize, ArithmeticError> {
    let count = text.chars().take(MAX_LENGTH + 1).count();
    if count > MAX_LENGTH {
        return Err(LENGTH_LIMIT.into());
    }
    Ok(count)
}

impl Node<'_> {
    /// Ajoute les tâches d'un calcul : son premier opérande, puis la suite.
    fn plan(self, tree: &Tree<'_>, depth: usize, tasks: &mut Vec<Task>) {
        let inner = depth + 1;
        let (then, first, first_depth) = match self {
            Self::Number(_) | Self::Variable(_) => return,
            Self::Unary(operator, operand) => (Task::ApplySign(operator), operand, inner),
            Self::Binary(operation) => {
                let then = Task::EvaluateRight {
                    operation,
                    depth: inner,
                };
                // `a + b + c…` : une longue suite d'opérations n'est pas une imbrication.
                let is_chain = matches!(tree.node(operation.left), Node::Binary(_));
                (then, operation.left, if is_chain { depth } else { inner })
            }
            Self::Conditional {
                condition,
                accepted,
                refused,
            } => {
                let then = Task::Choose {
                    accepted,
                    refused,
                    depth: inner,
                };
                (then, condition, inner)
            }
        };
        tasks.push(then);
        tasks.push(Task::Evaluate {
            node: first,
            depth: first_depth,
        });
    }
}
