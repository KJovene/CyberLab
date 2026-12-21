use super::error::{ArithmeticError, Problem};
use super::token::{BinaryOperator, Token, TokenKind, tokenize};
use super::tree::{Binary, Node, NodeId, Tree, UnaryOperator};
use crate::shell::limit::LimitExceeded;
use crate::text::trim_end;

/// Parenthèses, signes, `**` et `?:` ouverts les uns dans les autres.
const MAX_NESTING: usize = 64;
const NESTING_LIMIT: LimitExceeded = LimitExceeded::new(
    "niveau d'imbrication d'une expression $((…))",
    MAX_NESTING as u64,
);

/// Analyse `expression` : son arbre et la racine de cet arbre. Une expression vide vaut zéro.
pub(super) fn parse(expression: &str) -> Result<(Tree<'_>, NodeId), ArithmeticError> {
    let mut parser = Parser {
        expression,
        tokens: tokenize(expression)?,
        next: 0,
        open: Vec::new(),
        nesting: 0,
        tree: Tree::default(),
    };
    if parser.tokens.is_empty() {
        let root = parser.tree.add(Node::Number(0));
        return Ok((parser.tree, root));
    }
    loop {
        let operand = parser.operand()?;
        if let Some(root) = parser.after_operand(operand)? {
            return Ok((parser.tree, root));
        }
    }
}

/// Analyse par priorité des opérateurs. Ce qui est commencé attend dans une pile explicite : l'imbrication choisie
/// par le joueur ne coûte aucun appel.
struct Parser<'e> {
    expression: &'e str,
    tokens: Vec<Token<'e>>,
    /// Indice du jeton courant.
    next: usize,
    open: Vec<Open>,
    /// Éléments de `open` qui comptent comme un niveau d'imbrication.
    nesting: usize,
    tree: Tree<'e>,
}

/// Construction commencée, dont il manque le dernier opérande.
enum Open {
    /// `(…`
    Parenthesis,
    /// `condition ? …`
    Accepted { condition: NodeId },
    /// `condition ? accepted : …`
    Refused { condition: NodeId, accepted: NodeId },
    /// `-…`
    Sign(UnaryOperator),
    /// `left + …`
    Operation {
        operator: BinaryOperator,
        left: NodeId,
        right_position: usize,
    },
}

impl<'e> Parser<'e> {
    /// Lit un opérande, avec les signes et les parenthèses qui le précèdent.
    fn operand(&mut self) -> Result<NodeId, ArithmeticError> {
        loop {
            let Some(token) = self.peek() else {
                return Err(self.missing_last_operand());
            };
            let opened = match token {
                TokenKind::Number(value) => {
                    self.next += 1;
                    return Ok(self.tree.add(Node::Number(value)));
                }
                TokenKind::Name(name) => {
                    self.next += 1;
                    return Ok(self.tree.add(Node::Variable(name)));
                }
                TokenKind::OpenParenthesis => Open::Parenthesis,
                TokenKind::Binary(BinaryOperator::Add) => Open::Sign(UnaryOperator::Plus),
                TokenKind::Binary(BinaryOperator::Subtract) => Open::Sign(UnaryOperator::Minus),
                TokenKind::Not => Open::Sign(UnaryOperator::Not),
                TokenKind::Complement => Open::Sign(UnaryOperator::Complement),
                _ => return Err(self.error(Problem::OperandExpected)),
            };
            self.next += 1;
            self.push(opened)?;
        }
    }

    /// Lit ce qui suit un opérande, jusqu'à un opérateur qui en attend un autre ; à la fin de l'expression, donne sa
    /// racine.
    fn after_operand(&mut self, mut operand: NodeId) -> Result<Option<NodeId>, ArithmeticError> {
        loop {
            let token = self.peek();
            if let Some(TokenKind::Binary(operator)) = token {
                // De gauche à droite à priorité égale, sauf `**`.
                let is_right_to_left = operator == BinaryOperator::Power;
                let left = self.close(operand, operator.priority() + u8::from(is_right_to_left));
                self.next += 1;
                self.push(Open::Operation {
                    operator,
                    left,
                    right_position: self.position(),
                })?;
                return Ok(None);
            }
            if token == Some(TokenKind::Question) {
                let condition = self.close(operand, BinaryOperator::CONDITIONAL_PRIORITY + 1);
                self.next += 1;
                self.push(Open::Accepted { condition })?;
                return Ok(None);
            }
            operand = self.close(operand, 0);
            match (self.pop(), token) {
                (None, None) => return Ok(Some(operand)),
                (None, Some(_)) => return Err(self.error(Problem::UnexpectedToken)),
                (Some(Open::Accepted { condition }), Some(TokenKind::Colon)) => {
                    self.next += 1;
                    self.push(Open::Refused {
                        condition,
                        accepted: operand,
                    })?;
                    return Ok(None);
                }
                (Some(Open::Accepted { .. }), _) => return Err(self.error(Problem::ColonExpected)),
                (Some(_), Some(TokenKind::CloseParenthesis)) => self.next += 1,
                (Some(_), _) => return Err(self.error(Problem::ParenthesisExpected)),
            }
        }
    }

    /// Termine avec `operand` les constructions ouvertes de priorité `lowest` au moins, jusqu'à la première qui
    /// attend son propre jeton de fermeture.
    fn close(&mut self, mut operand: NodeId, lowest: u8) -> NodeId {
        while let Some(priority) = self.open.last().and_then(Open::priority)
            && priority >= lowest
            && let Some(node) = self.pop().and_then(|open| open.complete(operand))
        {
            operand = self.tree.add(node);
        }
        operand
    }

    fn push(&mut self, open: Open) -> Result<(), ArithmeticError> {
        self.nesting += usize::from(open.is_nested());
        if self.nesting > MAX_NESTING {
            return Err(NESTING_LIMIT.into());
        }
        self.open.push(open);
        Ok(())
    }

    fn pop(&mut self) -> Option<Open> {
        let open = self.open.pop()?;
        self.nesting -= usize::from(open.is_nested());
        Some(open)
    }

    fn peek(&self) -> Option<TokenKind<'e>> {
        self.tokens.get(self.next).map(|token| token.kind)
    }

    /// Position du jeton courant, ou fin de l'expression.
    fn position(&self) -> usize {
        let current = self.tokens.get(self.next);
        current.map_or(self.expression.len(), |token| token.position)
    }

    /// Erreur au jeton courant.
    fn error(&self, problem: Problem) -> ArithmeticError {
        problem.at(self.position(), self.expression)
    }

    /// À la fin, bash cite le dernier caractère écrit.
    fn missing_last_operand(&self) -> ArithmeticError {
        let last = trim_end(self.expression).chars().next_back();
        ArithmeticError::Invalid {
            expression: self.expression.to_owned(),
            problem: Problem::OperandExpected,
            token: last.map_or(String::new(), String::from),
        }
    }
}

impl Open {
    /// Priorité face à l'opérateur suivant ; `None` pour ce que seul un `)` ou un `:` termine.
    fn priority(&self) -> Option<u8> {
        match self {
            Self::Parenthesis | Self::Accepted { .. } => None,
            Self::Refused { .. } => Some(BinaryOperator::CONDITIONAL_PRIORITY),
            Self::Sign(_) => Some(BinaryOperator::SIGN_PRIORITY),
            Self::Operation { operator, .. } => Some(operator.priority()),
        }
    }

    fn is_nested(&self) -> bool {
        match self {
            Self::Operation { operator, .. } => *operator == BinaryOperator::Power,
            _ => true,
        }
    }

    /// Nœud terminé par son dernier opérande.
    fn complete(self, operand: NodeId) -> Option<Node<'static>> {
        match self {
            Self::Parenthesis | Self::Accepted { .. } => None,
            Self::Refused {
                condition,
                accepted,
            } => Some(Node::Conditional {
                condition,
                accepted,
                refused: operand,
            }),
            Self::Sign(operator) => Some(Node::Unary(operator, operand)),
            Self::Operation {
                operator,
                left,
                right_position,
            } => Some(Node::Binary(Binary {
                operator,
                left,
                right: operand,
                right_position,
            })),
        }
    }
}
