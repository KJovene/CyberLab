/// Ce que coûte la lecture d'un texte JSON, mesuré sans le lire.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct JsonShape {
    /// Plus grand nombre de listes et d'objets ouverts en même temps.
    pub nesting: usize,
    /// Nombre d'éléments, à peu près : au plus un par virgule et par liste ou objet ouvert.
    pub values: usize,
}

impl JsonShape {
    /// `text` : du JSON valable.
    pub fn of(text: &str) -> Self {
        let mut shape = Self::default();
        let mut depth = 0_usize;
        let mut in_string = false;
        let mut bytes = text.bytes();
        while let Some(byte) = bytes.next() {
            match byte {
                b'"' => in_string = !in_string,
                b'\\' if in_string => {
                    bytes.next();
                }
                b'[' | b'{' if !in_string => {
                    depth += 1;
                    shape.nesting = shape.nesting.max(depth);
                    shape.values += 1;
                }
                b',' if !in_string => shape.values += 1,
                b']' | b'}' if !in_string => depth = depth.saturating_sub(1),
                _ => {}
            }
        }
        shape
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn la_forme_se_mesure_hors_des_chaines() {
        let shape = |text| {
            let JsonShape { nesting, values } = JsonShape::of(text);
            (nesting, values)
        };
        assert_eq!(shape("1"), (0, 0));
        assert_eq!(shape(r#"{"a":[1,2,{"b":0}],"c":[]}"#), (3, 7));
        assert_eq!(shape(r#"["\"[[,[", "\\", 1]"#), (1, 3));
        assert_eq!(shape("[[],[[]]]"), (3, 5));
    }
}
