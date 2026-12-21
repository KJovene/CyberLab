use super::token::BinaryOperator;

/// Arbre d'une expression. Les nœuds sont rangés dans un tableau : même très longue, une expression se libère
/// sans récursion.
#[derive(Debug, Default)]
pub(super) struct Tree<'e> {
    nodes: Vec<Node<'e>>,
}

/// Place d'un nœud dans son arbre.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct NodeId(usize);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Node<'e> {
    Number(i64),
    Variable(&'e str),
    Unary(UnaryOperator, NodeId),
    Binary(Binary),
    /// `condition ? accepted : refused`
    Conditional {
        condition: NodeId,
        accepted: NodeId,
        refused: NodeId,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum UnaryOperator {
    Plus,
    Minus,
    Not,
    Complement,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct Binary {
    pub(super) operator: BinaryOperator,
    pub(super) left: NodeId,
    pub(super) right: NodeId,
    /// Position de l'opérande droit dans l'expression : bash la cite dans ses erreurs de calcul.
    pub(super) right_position: usize,
}

impl<'e> Tree<'e> {
    pub(super) fn add(&mut self, node: Node<'e>) -> NodeId {
        self.nodes.push(node);
        NodeId(self.nodes.len() - 1)
    }

    pub(super) fn node(&self, id: NodeId) -> Node<'e> {
        self.nodes[id.0]
    }
}
