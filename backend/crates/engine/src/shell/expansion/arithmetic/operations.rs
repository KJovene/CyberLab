//! Calculs sur 64 bits signés : ils débordent, comme ceux du processeur.

use super::error::{ArithmeticError, Problem};
use super::token::BinaryOperator;
use super::tree::{Binary, UnaryOperator};

impl BinaryOperator {
    /// Résultat que l'opérande gauche suffit à donner : l'autre n'est alors pas évalué.
    pub(super) fn value_from_left(self, left: i64) -> Option<i64> {
        match self {
            Self::And if left == 0 => Some(0),
            Self::Or if left != 0 => Some(1),
            _ => None,
        }
    }
}

impl UnaryOperator {
    pub(super) fn apply(self, value: i64) -> i64 {
        match self {
            Self::Plus => value,
            Self::Minus => value.wrapping_neg(),
            Self::Not => i64::from(value == 0),
            Self::Complement => !value,
        }
    }
}

impl Binary {
    pub(super) fn apply(
        self,
        left: i64,
        right: i64,
        expression: &str,
    ) -> Result<i64, ArithmeticError> {
        let invalid = |problem: Problem| problem.at(self.right_position, expression);
        Ok(match self.operator {
            BinaryOperator::Comma => right,
            BinaryOperator::Or => i64::from(left != 0 || right != 0),
            BinaryOperator::And => i64::from(left != 0 && right != 0),
            BinaryOperator::BitOr => left | right,
            BinaryOperator::BitXor => left ^ right,
            BinaryOperator::BitAnd => left & right,
            BinaryOperator::Equal => i64::from(left == right),
            BinaryOperator::NotEqual => i64::from(left != right),
            BinaryOperator::Less => i64::from(left < right),
            BinaryOperator::LessOrEqual => i64::from(left <= right),
            BinaryOperator::Greater => i64::from(left > right),
            BinaryOperator::GreaterOrEqual => i64::from(left >= right),
            BinaryOperator::ShiftLeft => left.wrapping_shl(shift(right)),
            BinaryOperator::ShiftRight => left.wrapping_shr(shift(right)),
            BinaryOperator::Add => left.wrapping_add(right),
            BinaryOperator::Subtract => left.wrapping_sub(right),
            BinaryOperator::Multiply => left.wrapping_mul(right),
            BinaryOperator::Divide | BinaryOperator::Remainder if right == 0 => {
                return Err(invalid(Problem::DivisionByZero));
            }
            BinaryOperator::Divide => left.wrapping_div(right),
            BinaryOperator::Remainder => left.wrapping_rem(right),
            BinaryOperator::Power if right < 0 => return Err(invalid(Problem::NegativeExponent)),
            BinaryOperator::Power => power(left, right),
        })
    }
}

/// Seuls les six bits de poids faible comptent, comme pour le processeur.
fn shift(count: i64) -> u32 {
    (count & 63) as u32
}

/// Puissance qui déborde comme une suite de multiplications ; `exponent` est positif.
fn power(base: i64, exponent: i64) -> i64 {
    let mut result = 1_i64;
    let mut square = base;
    let mut left = exponent;
    while left > 0 {
        if left & 1 == 1 {
            result = result.wrapping_mul(square);
        }
        square = square.wrapping_mul(square);
        left >>= 1;
    }
    result
}
