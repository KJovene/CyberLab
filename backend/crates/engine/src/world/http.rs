use std::collections::BTreeMap;

use crate::name_set::NameSet;

/// En-têtes HTTP, dans leur ordre d'envoi ; la casse des noms ne compte pas.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Headers {
    fields: Vec<(String, String)>,
}

impl Headers {
    /// Des en-têtes placés l'un après l'autre : le dernier d'un même nom l'emporte, à sa place.
    pub fn of(fields: Vec<(String, String)>) -> Self {
        let mut known = NameSet::default();
        let is_last = |(name, _): &(String, String)| known.insert(name.to_ascii_lowercase());
        let mut fields: Vec<_> = fields.into_iter().rev().filter(is_last).collect();
        fields.reverse();
        Self { fields }
    }

    pub fn get(&self, name: &str) -> Option<&str> {
        self.iter()
            .find(|(existing, _)| existing.eq_ignore_ascii_case(name))
            .map(|(_, value)| value)
    }

    /// Place un en-tête à la fin, à la place de celui du même nom.
    pub fn set(&mut self, name: impl Into<String>, value: impl Into<String>) {
        let name = name.into();
        self.remove(&name);
        self.fields.push((name, value.into()));
    }

    /// Retire un en-tête et le renvoie, avec son nom tel qu'il était écrit.
    pub fn remove(&mut self, name: &str) -> Option<(String, String)> {
        let position = self
            .fields
            .iter()
            .position(|(existing, _)| existing.eq_ignore_ascii_case(name))?;
        Some(self.fields.remove(position))
    }

    pub fn iter(&self) -> impl Iterator<Item = (&str, &str)> {
        self.fields
            .iter()
            .map(|(name, value)| (name.as_str(), value.as_str()))
    }
}

/// Requête reçue par un service.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HttpRequest {
    method: String,
    path: String,
    query: BTreeMap<String, String>,
    headers: Headers,
    body: String,
    form: BTreeMap<String, String>,
}

impl HttpRequest {
    /// `path` : chemin demandé, sans les paramètres qui suivent `?`.
    pub fn new(method: impl Into<String>, path: impl Into<String>) -> Self {
        Self {
            method: method.into(),
            path: path.into(),
            query: BTreeMap::new(),
            headers: Headers::default(),
            body: String::new(),
            form: BTreeMap::new(),
        }
    }

    pub fn with_query(mut self, query: BTreeMap<String, String>) -> Self {
        self.query = query;
        self
    }

    pub fn with_headers(mut self, headers: Headers) -> Self {
        self.headers = headers;
        self
    }

    pub fn with_body(mut self, body: impl Into<String>) -> Self {
        self.body = body.into();
        self
    }

    /// Champs du formulaire décodés depuis le corps.
    pub fn with_form(mut self, form: BTreeMap<String, String>) -> Self {
        self.form = form;
        self
    }

    pub fn method(&self) -> &str {
        &self.method
    }

    pub fn path(&self) -> &str {
        &self.path
    }

    pub fn headers(&self) -> &Headers {
        &self.headers
    }

    pub fn body(&self) -> &str {
        &self.body
    }

    /// Paramètres de l'adresse, décodés.
    pub fn query(&self) -> &BTreeMap<String, String> {
        &self.query
    }

    /// Champs du formulaire, décodés.
    pub fn form(&self) -> &BTreeMap<String, String> {
        &self.form
    }

    pub fn query_parameter(&self, name: &str) -> Option<&str> {
        self.query.get(name).map(String::as_str)
    }

    pub fn form_field(&self, name: &str) -> Option<&str> {
        self.form.get(name).map(String::as_str)
    }
}

/// Réponse d'un service.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HttpResponse {
    status: u16,
    reason: Option<String>,
    headers: Headers,
    body: String,
}

impl HttpResponse {
    pub fn new(status: u16, body: impl Into<String>) -> Self {
        Self {
            status,
            reason: None,
            headers: Headers::default(),
            body: body.into(),
        }
    }

    pub fn with_header(mut self, name: impl Into<String>, value: impl Into<String>) -> Self {
        self.headers.set(name, value);
        self
    }

    /// Remplace tous les en-têtes.
    pub fn with_headers(mut self, headers: Headers) -> Self {
        self.headers = headers;
        self
    }

    pub fn without_body(mut self) -> Self {
        self.body.clear();
        self
    }

    /// Texte de la ligne de statut, s'il diffère de la norme (nginx : « Not Allowed »).
    pub fn with_reason(mut self, reason: impl Into<String>) -> Self {
        self.reason = Some(reason.into());
        self
    }

    pub fn status(&self) -> u16 {
        self.status
    }

    pub fn reason(&self) -> Option<&str> {
        self.reason.as_deref()
    }

    pub fn headers(&self) -> &Headers {
        &self.headers
    }

    pub fn body(&self) -> &str {
        &self.body
    }
}
