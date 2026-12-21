use super::error::{ArithmeticError, Problem};
use crate::shell::syntax::{is_name_character, is_name_start};
use crate::text::is_white_space;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct Token<'e> {
    pub(super) kind: TokenKind<'e>,
    /// Position en octets dans l'expression.
    pub(super) position: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum TokenKind<'e> {
    Number(i64),
    Name(&'e str),
    /// `+` et `-` sont aussi des signes.
    Binary(BinaryOperator),
    /// `!`
    Not,
    /// `~`
    Complement,
    Question,
    Colon,
    OpenParenthesis,
    CloseParenthesis,
    /// `=`, `+=`, `++`… : reconnu pour être refusé.
    Assignment,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum BinaryOperator {
    Comma,
    Or,
    And,
    BitOr,
    BitXor,
    BitAnd,
    Equal,
    NotEqual,
    Less,
    LessOrEqual,
    Greater,
    GreaterOrEqual,
    ShiftLeft,
    ShiftRight,
    Add,
    Subtract,
    Multiply,
    Divide,
    Remainder,
    Power,
}

impl BinaryOperator {
    /// Priorité de `a ? b : c`.
    pub(super) const CONDITIONAL_PRIORITY: u8 = 2;
    /// Priorité d'un signe : `-2**2` vaut 4.
    pub(super) const SIGN_PRIORITY: u8 = 14;

    /// Plus elle est haute, plus l'opérateur retient ses opérandes.
    pub(super) fn priority(self) -> u8 {
        match self {
            Self::Comma => 1,
            Self::Or => 3,
            Self::And => 4,
            Self::BitOr => 5,
            Self::BitXor => 6,
            Self::BitAnd => 7,
            Self::Equal | Self::NotEqual => 8,
            Self::Less | Self::LessOrEqual | Self::Greater | Self::GreaterOrEqual => 9,
            Self::ShiftLeft | Self::ShiftRight => 10,
            Self::Add | Self::Subtract => 11,
            Self::Multiply | Self::Divide | Self::Remainder => 12,
            Self::Power => 13,
        }
    }
}

/// Écriture de chaque opérateur ; ceux qui commencent par un autre viennent avant lui.
const OPERATORS: [(&str, TokenKind<'static>); 39] = [
    ("<<=", TokenKind::Assignment),
    (">>=", TokenKind::Assignment),
    ("**", TokenKind::Binary(BinaryOperator::Power)),
    ("<<", TokenKind::Binary(BinaryOperator::ShiftLeft)),
    (">>", TokenKind::Binary(BinaryOperator::ShiftRight)),
    ("<=", TokenKind::Binary(BinaryOperator::LessOrEqual)),
    (">=", TokenKind::Binary(BinaryOperator::GreaterOrEqual)),
    ("==", TokenKind::Binary(BinaryOperator::Equal)),
    ("!=", TokenKind::Binary(BinaryOperator::NotEqual)),
    ("&&", TokenKind::Binary(BinaryOperator::And)),
    ("||", TokenKind::Binary(BinaryOperator::Or)),
    ("+=", TokenKind::Assignment),
    ("-=", TokenKind::Assignment),
    ("*=", TokenKind::Assignment),
    ("/=", TokenKind::Assignment),
    ("%=", TokenKind::Assignment),
    ("&=", TokenKind::Assignment),
    ("|=", TokenKind::Assignment),
    ("^=", TokenKind::Assignment),
    ("++", TokenKind::Assignment),
    ("--", TokenKind::Assignment),
    ("=", TokenKind::Assignment),
    ("+", TokenKind::Binary(BinaryOperator::Add)),
    ("-", TokenKind::Binary(BinaryOperator::Subtract)),
    ("*", TokenKind::Binary(BinaryOperator::Multiply)),
    ("/", TokenKind::Binary(BinaryOperator::Divide)),
    ("%", TokenKind::Binary(BinaryOperator::Remainder)),
    ("<", TokenKind::Binary(BinaryOperator::Less)),
    (">", TokenKind::Binary(BinaryOperator::Greater)),
    ("&", TokenKind::Binary(BinaryOperator::BitAnd)),
    ("|", TokenKind::Binary(BinaryOperator::BitOr)),
    ("^", TokenKind::Binary(BinaryOperator::BitXor)),
    (",", TokenKind::Binary(BinaryOperator::Comma)),
    ("!", TokenKind::Not),
    ("~", TokenKind::Complement),
    ("?", TokenKind::Question),
    (":", TokenKind::Colon),
    ("(", TokenKind::OpenParenthesis),
    (")", TokenKind::CloseParenthesis),
];

/// Découpe `expression` en nombres, noms et opérateurs.
pub(super) fn tokenize(expression: &str) -> Result<Vec<Token<'_>>, ArithmeticError> {
    let mut tokens = Vec::new();
    let mut position = 0;
    loop {
        let rest = expression[position..].trim_start_matches(is_white_space);
        position = expression.len() - rest.len();
        let Some(first) = rest.chars().next() else {
            return Ok(tokens);
        };
        let (kind, length) = if first.is_ascii_digit() {
            let (value, length) = read_number(expression, position)?;
            (TokenKind::Number(value), length)
        } else if is_name_start(first) {
            let end = rest.find(|c| !is_name_character(c)).unwrap_or(rest.len());
            (TokenKind::Name(&rest[..end]), end)
        } else {
            let operator = OPERATORS.iter().find(|(text, _)| rest.starts_with(text));
            let (text, kind) =
                operator.ok_or_else(|| Problem::InvalidOperator.at(position, expression))?;
            (*kind, text.len())
        };
        if kind == TokenKind::Assignment {
            return Err(ArithmeticError::UnsupportedAssignment);
        }
        tokens.push(Token { kind, position });
        position += length;
    }
}

/// Nombre qui commence à `position`, et sa longueur : décimal, octal (`017`) ou hexadécimal (`0x1f`). Un nombre
/// trop grand déborde, comme un calcul.
fn read_number(expression: &str, position: usize) -> Result<(i64, usize), ArithmeticError> {
    let rest = &expression[position..];
    let prefixed = rest.strip_prefix("0x").or_else(|| rest.strip_prefix("0X"));
    let hexadecimal = prefixed.map_or("", |text| leading_digits(text, 16));
    let decimal = leading_digits(rest, 10);
    let (digits, radix, length) = if !hexadecimal.is_empty() {
        (hexadecimal, 16, hexadecimal.len() + 2)
    } else if decimal.len() > 1 && decimal.starts_with('0') {
        (decimal, 8, decimal.len())
    } else {
        (decimal, 10, decimal.len())
    };
    let after = &rest[length..];
    if after.starts_with('#') {
        return Err(ArithmeticError::UnsupportedBase);
    }
    let mut value = 0_i64;
    for digit in digits.chars() {
        let digit = digit.to_digit(radix);
        // Bash ne cite alors que le nombre.
        let digit = digit.ok_or_else(|| Problem::InvalidDigit.at(0, digits))?;
        value = value
            .wrapping_mul(i64::from(radix))
            .wrapping_add(i64::from(digit));
    }
    if after.starts_with(is_name_start) {
        return Err(Problem::InvalidDigit.at(position, expression));
    }
    Ok((value, length))
}

fn leading_digits(text: &str, radix: u32) -> &str {
    let end = text.find(|c: char| !c.is_digit(radix));
    &text[..end.unwrap_or(text.len())]
}
