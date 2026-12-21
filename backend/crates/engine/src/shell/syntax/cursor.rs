/// Position de lecture dans un texte, toujours entre deux caractères.
#[derive(Debug)]
pub(super) struct Cursor<'a> {
    text: &'a str,
    position: usize,
}

impl<'a> Cursor<'a> {
    pub(super) fn new(text: &'a str) -> Self {
        Self { text, position: 0 }
    }

    /// Position en octets.
    pub(super) fn position(&self) -> usize {
        self.position
    }

    /// Texte entre deux positions déjà atteintes.
    pub(super) fn between(&self, start: usize, end: usize) -> &'a str {
        &self.text[start..end]
    }

    /// Texte qui reste à lire.
    pub(super) fn rest(&self) -> &'a str {
        &self.text[self.position..]
    }

    pub(super) fn peek(&self) -> Option<char> {
        self.rest().chars().next()
    }

    pub(super) fn take(&mut self) -> Option<char> {
        let next = self.peek()?;
        self.position += next.len_utf8();
        Some(next)
    }

    /// Lit `expected` s'il vient maintenant.
    pub(super) fn take_text(&mut self, expected: &str) -> bool {
        let is_next = self.rest().starts_with(expected);
        if is_next {
            self.position += expected.len();
        }
        is_next
    }

    pub(super) fn take_while(&mut self, accepts: impl Fn(char) -> bool) -> &'a str {
        let rest = self.rest();
        let end = rest.find(|c| !accepts(c)).unwrap_or(rest.len());
        self.position += end;
        &rest[..end]
    }

    /// Texte jusqu'au prochain `delimiter`, lu lui aussi ; `None` s'il n'y en a plus.
    pub(super) fn take_until(&mut self, delimiter: char) -> Option<&'a str> {
        let (content, _) = self.rest().split_once(delimiter)?;
        self.position += content.len() + delimiter.len_utf8();
        Some(content)
    }

    /// Comme `take_until`, mais une barre oblique inverse protège le caractère qui la suit.
    pub(super) fn take_until_unescaped(&mut self, delimiter: char) -> Option<&'a str> {
        let rest = self.rest();
        let start = self.position;
        loop {
            let before = self.position - start;
            match self.take()? {
                '\\' => {
                    self.take();
                }
                character if character == delimiter => return Some(&rest[..before]),
                _ => {}
            }
        }
    }
}
