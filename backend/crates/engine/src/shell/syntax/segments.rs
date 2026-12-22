//! Lecture d'un mot en morceaux : guillemets, échappements et développements `$…`.

use super::ast::{Expansion, QuotedPart, Segment, is_name_character, is_name_start};
use super::cursor::Cursor;
use super::error::SyntaxError;
use super::escapes::EscapeStyle;
use super::nesting::Enclosure;

/// Caractères qui terminent un mot, hors guillemets.
const METACHARACTERS: [char; 10] = [' ', '\t', '\n', '<', '>', '&', '|', ';', '(', ')'];

/// Étendue du texte à lire.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Extent {
    /// Jusqu'à la fin du mot, ou jusqu'au guillemet fermant.
    Delimited,
    /// Tout le texte : le mot d'un `${X:-mot}`, une expression `$((…))`.
    WholeText,
}

/// Lit le mot qui commence à la position de `cursor`.
pub(super) fn read_word(cursor: &mut Cursor<'_>) -> Result<Vec<Segment>, SyntaxError> {
    read_segments(cursor, Extent::Delimited)
}

/// Lit tout `text` comme un seul mot, espaces et opérateurs compris : le mot d'un `${X:-mot}`, un motif ou une
/// expression `$((…))`. Avec `is_quoted`, il est lu comme entre guillemets doubles, et les `"` qu'il contient
/// disparaissent.
pub(crate) fn parse_operand(text: &str, is_quoted: bool) -> Result<Vec<Segment>, SyntaxError> {
    let mut cursor = Cursor::new(text);
    if is_quoted {
        let parts = read_quoted_parts(&mut cursor, Extent::WholeText)?;
        Ok(vec![Segment::DoubleQuoted(parts)])
    } else {
        read_segments(&mut cursor, Extent::WholeText)
    }
}

fn read_segments(cursor: &mut Cursor<'_>, extent: Extent) -> Result<Vec<Segment>, SyntaxError> {
    let is_word = extent == Extent::Delimited;
    let mut segments = Pieces::new(Segment::Literal);
    while let Some(character) = cursor.peek() {
        if is_word && METACHARACTERS.contains(&character) {
            break;
        }
        // Dans un mot, une barre oblique inverse en fin de ligne le continue sur la suivante.
        if is_word && cursor.take_text("\\\n") {
            continue;
        }
        cursor.take();
        match character {
            '\\' => {
                let protected = cursor.take().unwrap_or('\\');
                segments.push(Segment::Protected(protected.into()));
            }
            '\'' => {
                let content = cursor.take_until('\'');
                let content = content.ok_or(SyntaxError::Unclosed('\''))?;
                segments.push(Segment::Protected(content.to_owned()));
            }
            '"' => segments.push(read_double_quotes(cursor)?),
            '`' => segments.push(Segment::Expansion(read_backquotes(cursor, false)?)),
            '$' if cursor.take_text("'") => {
                let content = cursor.take_until_unescaped('\'');
                let content = content.ok_or(SyntaxError::Unclosed('\''))?;
                let decoded = EscapeStyle::AnsiQuotes.decode(content);
                segments.push(Segment::Protected(decoded.text));
            }
            // `$"…"` : traduction selon la langue, sans effet ici.
            '$' if is_word && cursor.take_text("\"") => segments.push(read_double_quotes(cursor)?),
            '$' => match read_expansion(cursor, false)? {
                Some(expansion) => segments.push(Segment::Expansion(expansion)),
                None => segments.literal.push('$'),
            },
            _ => segments.literal.push(character),
        }
    }
    Ok(segments.finish())
}

/// Texte entre guillemets doubles, le premier étant lu.
fn read_double_quotes(cursor: &mut Cursor<'_>) -> Result<Segment, SyntaxError> {
    read_quoted_parts(cursor, Extent::Delimited).map(Segment::DoubleQuoted)
}

fn read_quoted_parts(
    cursor: &mut Cursor<'_>,
    extent: Extent,
) -> Result<Vec<QuotedPart>, SyntaxError> {
    let ends_with_quote = extent == Extent::Delimited;
    let mut parts = Pieces::new(QuotedPart::Literal);
    while let Some(character) = cursor.take() {
        match character {
            '"' if ends_with_quote => return Ok(parts.finish()),
            '"' => {}
            '\\' => match cursor.peek() {
                Some('\n') if ends_with_quote => {
                    cursor.take();
                }
                Some(protected @ ('"' | '\\' | '$' | '`')) => {
                    cursor.take();
                    parts.literal.push(protected);
                }
                _ => parts.literal.push('\\'),
            },
            '`' => parts.push(QuotedPart::Expansion(read_backquotes(cursor, true)?)),
            '$' => match read_expansion(cursor, true)? {
                Some(expansion) => parts.push(QuotedPart::Expansion(expansion)),
                None => parts.literal.push('$'),
            },
            _ => parts.literal.push(character),
        }
    }
    if ends_with_quote {
        return Err(SyntaxError::Unclosed('"'));
    }
    Ok(parts.finish())
}

/// Développement annoncé par un `$` déjà lu ; `None` si ce `$` n'est qu'un caractère.
fn read_expansion(
    cursor: &mut Cursor<'_>,
    is_quoted: bool,
) -> Result<Option<Expansion>, SyntaxError> {
    if cursor.take_text("{") {
        let content = Enclosure::parameter(is_quoted).read_content(cursor)?;
        return Ok(Some(Expansion::Parameter(content.to_owned())));
    }
    if cursor.take_text("(") {
        let content = Enclosure::SUBSTITUTION.read_content(cursor)?;
        let expression = content
            .strip_prefix('(')
            .and_then(|content| content.strip_suffix(')'));
        return Ok(Some(match expression {
            Some(expression) => Expansion::Arithmetic(expression.to_owned()),
            None => Expansion::Command(content.to_owned()),
        }));
    }
    let name = match cursor.peek() {
        Some(first) if is_name_start(first) => cursor.take_while(is_name_character).to_owned(),
        Some(special) if special.is_ascii_digit() || "?#@*$!-".contains(special) => {
            cursor.take();
            special.into()
        }
        _ => return Ok(None),
    };
    Ok(Some(Expansion::Variable(name)))
}

/// `` `…` ``, le premier accent étant lu. Une barre oblique inverse n'y protège que `$`, `` ` ``, elle-même et,
/// entre guillemets doubles, `"` : elle disparaît alors de la commande.
fn read_backquotes(cursor: &mut Cursor<'_>, is_quoted: bool) -> Result<Expansion, SyntaxError> {
    let content = cursor.take_until_unescaped('`');
    let mut characters = content.ok_or(SyntaxError::Unclosed('`'))?.chars();
    let mut command = String::new();
    while let Some(character) = characters.next() {
        if character != '\\' {
            command.push(character);
            continue;
        }
        match characters.next() {
            Some(protected @ ('$' | '`' | '\\')) => command.push(protected),
            Some('"') if is_quoted => command.push('"'),
            Some(other) => command.extend(['\\', other]),
            None => command.push('\\'),
        }
    }
    Ok(Expansion::Command(command))
}

/// Morceaux déjà lus, et texte ordinaire en attente : il ne forme qu'un morceau.
struct Pieces<P> {
    done: Vec<P>,
    literal: String,
    from_literal: fn(String) -> P,
}

impl<P> Pieces<P> {
    fn new(from_literal: fn(String) -> P) -> Self {
        Self {
            done: Vec::new(),
            literal: String::new(),
            from_literal,
        }
    }

    fn push(&mut self, piece: P) {
        self.end_literal();
        self.done.push(piece);
    }

    fn finish(mut self) -> Vec<P> {
        self.end_literal();
        self.done
    }

    fn end_literal(&mut self) {
        if !self.literal.is_empty() {
            let literal = std::mem::take(&mut self.literal);
            self.done.push((self.from_literal)(literal));
        }
    }
}
