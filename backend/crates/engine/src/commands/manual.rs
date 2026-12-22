use crate::text::is_white_space;

/// Largeur maximale d'une ligne, lisible sur un téléphone.
const WIDTH: usize = 70;
const INDENT: &str = "    ";
const HANGING_INDENT: &str = "      ";
const EXAMPLE_INDENT: &str = "        ";
/// Une option plus longue est seule sur sa ligne, son explication en dessous.
const LONGEST_INLINE_OPTION: usize = 6;
/// Ponctuation fermante : jamais en début de ligne, elle reste avec le mot d'avant.
const CLOSING: [char; 9] = ['»', ':', ';', '!', '?', '.', ',', ')', ']'];

/// Page de manuel d'une commande, en français.
#[derive(Debug)]
pub struct Manual {
    /// Formes d'appel, chacune commençant par le nom de la commande.
    pub synopsis: &'static [&'static str],
    /// Paragraphes, qui tutoient le joueur.
    pub description: &'static [&'static str],
    /// Options prises en charge, et seulement elles : forme et explication.
    pub options: &'static [(&'static str, &'static str)],
    /// Lignes à essayer dans CyberLab, et ce qu'elles font.
    pub examples: &'static [(&'static str, &'static str)],
    /// Suite de « Non simulé dans CyberLab : ».
    pub not_simulated: Option<&'static str>,
    pub see_also: &'static [&'static str],
}

impl Manual {
    /// Aide de `commande --help` : le synopsis, le résumé et le renvoi vers `man`.
    pub fn short_help(&self, name: &str, summary: &str) -> String {
        let mut lines = vec!["Utilisation :".to_owned()];
        for form in self.synopsis {
            lines.extend(wrap(form, "  ", INDENT));
        }
        lines.extend(wrap(summary, "", ""));
        lines.push(format!(
            "Tape « man {name} » pour la page complète (options et exemples)."
        ));
        into_text(&lines)
    }

    /// Aide d'une commande interne, comme celle de `help` dans bash : synopsis, résumé et premier paragraphe.
    pub fn builtin_help(&self, name: &str, summary: &str) -> String {
        let mut lines = wrap(
            &format!("{name}: {}", self.synopsis.join(" | ")),
            "",
            INDENT,
        );
        lines.extend(wrap(summary, INDENT, INDENT));
        lines.push(String::new());
        if let Some(first) = self.description.first() {
            lines.extend(wrap(first, INDENT, INDENT));
            lines.push(String::new());
        }
        lines.push(format!(
            "{INDENT}Tape « man {name} » pour la page complète."
        ));
        into_text(&lines)
    }

    /// Page complète, telle que `man` l'affiche.
    pub fn page(&self, name: &str, summary: &str) -> String {
        let mut lines = vec!["NOM".to_owned()];
        lines.extend(wrap(&format!("{name} - {summary}"), INDENT, HANGING_INDENT));
        lines.extend(["".to_owned(), "SYNOPSIS".to_owned()]);
        for form in self.synopsis {
            lines.extend(wrap(form, INDENT, HANGING_INDENT));
        }
        lines.extend(["".to_owned(), "DESCRIPTION".to_owned()]);
        let paragraphs = self.description.iter();
        lines.extend(spaced(paragraphs.map(|text| wrap(text, INDENT, INDENT))));
        if !self.options.is_empty() {
            lines.extend(["".to_owned(), "OPTIONS".to_owned()]);
            lines.extend(self.option_lines());
        }
        if let Some(missing) = self.not_simulated {
            lines.push(String::new());
            let text = format!("Non simulé dans CyberLab : {missing}");
            lines.extend(wrap(&text, INDENT, INDENT));
        }
        lines.extend(["".to_owned(), "EXEMPLES".to_owned()]);
        lines.extend(spaced(self.examples.iter().map(|(line, text)| {
            let mut example = vec![format!("{INDENT}{line}")];
            example.extend(wrap(text, EXAMPLE_INDENT, EXAMPLE_INDENT));
            example
        })));
        if !self.see_also.is_empty() {
            lines.extend(["".to_owned(), "VOIR AUSSI".to_owned()]);
            lines.extend(wrap(&self.see_also.join(", "), INDENT, INDENT));
        }
        into_text(&lines)
    }

    /// Options courtes dans une colonne commune, à gauche de leur explication.
    fn option_lines(&self) -> Vec<String> {
        let lengths = self.options.iter().map(|(form, _)| length(form));
        let inline = lengths.filter(|length| *length <= LONGEST_INLINE_OPTION);
        let column = inline.max().unwrap_or_default().max(2) + 2;
        let hanging = format!("{INDENT}{:column$}", "");
        let mut lines = Vec::new();
        for (form, text) in self.options {
            if length(form) <= LONGEST_INLINE_OPTION {
                lines.extend(wrap(text, &format!("{INDENT}{form:column$}"), &hanging));
            } else {
                lines.push(format!("{INDENT}{form}"));
                lines.extend(wrap(text, &hanging, &hanging));
            }
        }
        lines
    }
}

/// Replie un texte en lignes, la première précédée de `first`, les autres de `rest`.
fn wrap(text: &str, first: &str, rest: &str) -> Vec<String> {
    let mut lines = Vec::new();
    let mut line = first.to_owned();
    let mut is_empty = true;
    for word in unbreakable_words(text) {
        if !is_empty && length(&line) + 1 + length(&word) > WIDTH {
            lines.push(std::mem::replace(&mut line, rest.to_owned()));
        } else if !is_empty {
            line.push(' ');
        }
        line.push_str(&word);
        is_empty = false;
    }
    lines.push(line);
    lines
}

/// Mots d'un texte, la ponctuation française et les guillemets joints au mot voisin.
fn unbreakable_words(text: &str) -> Vec<String> {
    let mut words: Vec<String> = Vec::new();
    let mut after_opening_quote = false;
    for word in text.split(is_white_space).filter(|word| !word.is_empty()) {
        match words.last_mut() {
            Some(previous) if after_opening_quote || word.starts_with(CLOSING) => {
                previous.push(' ');
                previous.push_str(word);
            }
            _ => words.push(word.to_owned()),
        }
        after_opening_quote = word == "«";
    }
    words
}

/// Blocs de lignes séparés par une ligne vide.
fn spaced(blocks: impl Iterator<Item = Vec<String>>) -> Vec<String> {
    let blocks: Vec<Vec<String>> = blocks.collect();
    blocks.join(&String::new())
}

fn length(text: &str) -> usize {
    text.chars().count()
}

fn into_text(lines: &[String]) -> String {
    lines.join("\n") + "\n"
}
