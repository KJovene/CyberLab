use std::fmt;

use serde::de::{Deserialize, Deserializer, IgnoredAny, SeqAccess, Visitor};
use serde_json::value::RawValue;

use super::RunJournal;

/// Liste JSON dont les éléments restent du texte. Au-delà du nombre d'actions permis, ils sont comptés sans être gardés.
pub(super) struct RawList<'a> {
    pub(super) first: Vec<&'a RawValue>,
    pub(super) length: usize,
}

impl<'de: 'a, 'a> Deserialize<'de> for RawList<'a> {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        deserializer.deserialize_seq(ListVisitor)
    }
}

struct ListVisitor;

impl<'de> Visitor<'de> for ListVisitor {
    type Value = RawList<'de>;

    fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("une liste")
    }

    fn visit_seq<A: SeqAccess<'de>>(self, mut sequence: A) -> Result<Self::Value, A::Error> {
        let mut first = Vec::new();
        while first.len() < RunJournal::MAX_ACTIONS {
            let Some(element) = sequence.next_element()? else {
                let length = first.len();
                return Ok(RawList { first, length });
            };
            first.push(element);
        }
        let mut length = first.len();
        while sequence.next_element::<IgnoredAny>()?.is_some() {
            length += 1;
        }
        Ok(RawList { first, length })
    }
}
