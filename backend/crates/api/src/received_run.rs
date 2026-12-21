use std::borrow::Cow;
use std::fmt;

use cyberlab_application::domain::Timestamp;
use cyberlab_application::domain::journal::{JournalError, RunJournal};
use cyberlab_application::domain::lenient_json;
use serde::de::{Deserialize, Deserializer, IgnoredAny, MapAccess, Visitor};
use serde_json::value::RawValue;

use crate::errors::ApiError;

/// Partie envoyée par l'interface, vérifiée. Sa forme est décrite par `SaveRunRequest`.
#[derive(Debug, PartialEq)]
pub struct ReceivedRun {
    pub journal: RunJournal,
    pub started_at: Option<Timestamp>,
}

impl ReceivedRun {
    pub fn read(body: &str) -> Result<Self, ApiError> {
        let body = lenient_json::repair(body);
        let fields = Fields::read(&body)?;
        let actions = fields.actions.map(RawValue::get);
        let actions = actions.filter(|actions| actions.starts_with('['));
        let actions = actions.ok_or(ApiError::ActionsNotAList)?;
        let started_at = fields.started_at.map(read_date).transpose()?;
        let journal = RunJournal::read(actions).map_err(|error| match error {
            JournalError::TooManyActions => ApiError::TooManyActions,
            JournalError::InvalidAction => ApiError::InvalidActions,
        })?;
        Ok(Self {
            journal,
            started_at,
        })
    }
}

fn read_date(json: &RawValue) -> Result<Timestamp, ApiError> {
    let date: Option<String> = serde_json::from_str(json.get()).ok();
    date.and_then(|date| Timestamp::parse_iso(&date))
        .ok_or(ApiError::InvalidStartDate)
}

/// Les seuls champs lus du corps, encore en texte.
#[derive(Default)]
struct Fields<'a> {
    actions: Option<&'a RawValue>,
    started_at: Option<&'a RawValue>,
}

impl<'a> Fields<'a> {
    fn read(body: &'a str) -> Result<Self, ApiError> {
        serde_json::from_str(body).or_else(|_| {
            // Du JSON valable, mais pas un objet : il n'a aucun champ.
            let is_json = serde_json::from_str::<IgnoredAny>(body).is_ok();
            is_json.then(Self::default).ok_or(ApiError::InvalidJson)
        })
    }
}

impl<'de: 'a, 'a> Deserialize<'de> for Fields<'a> {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        deserializer.deserialize_map(FieldsVisitor)
    }
}

/// Écrit à la main : un champ répété garde sa dernière valeur et `null` reste distinct d'un champ absent, comme en
/// JavaScript.
struct FieldsVisitor;

impl<'de> Visitor<'de> for FieldsVisitor {
    type Value = Fields<'de>;

    fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("un objet")
    }

    fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
        let mut fields = Fields::default();
        while let Some(name) = map.next_key::<Cow<'de, str>>()? {
            match name.as_ref() {
                "actions" => fields.actions = Some(map.next_value()?),
                "startedAt" => fields.started_at = Some(map.next_value()?),
                _ => {
                    map.next_value::<IgnoredAny>()?;
                }
            }
        }
        Ok(fields)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn error(body: &str) -> ApiError {
        ReceivedRun::read(body).unwrap_err()
    }

    #[test]
    fn la_premiere_erreur_est_celle_de_l_application_actuelle() {
        let many = format!("[{}0]", "0,".repeat(2_000));
        for (body, expected) in [
            ("{oups".to_owned(), ApiError::InvalidJson),
            (r#"{"actions":[]} x"#.to_owned(), ApiError::InvalidJson),
            // Une faute après 2 001 actions compte encore.
            (
                format!(r#"{{"actions":{many},"x":}}"#),
                ApiError::InvalidJson,
            ),
            ("[[]]".to_owned(), ApiError::ActionsNotAList),
            (r#"{"actions":{}}"#.to_owned(), ApiError::ActionsNotAList),
            (
                r#"{"actions":null,"startedAt":1}"#.to_owned(),
                ApiError::ActionsNotAList,
            ),
            (
                format!(r#"{{"actions":{many},"startedAt":null}}"#),
                ApiError::InvalidStartDate,
            ),
            (format!(r#"{{"actions":{many}}}"#), ApiError::TooManyActions),
            (r#"{"actions":[0]}"#.to_owned(), ApiError::InvalidActions),
        ] {
            let start: String = body.chars().take(60).collect();
            assert_eq!(error(&body), expected, "{start}");
        }
    }

    #[test]
    fn un_champ_repete_garde_sa_derniere_valeur() {
        let body = r#"{ "startedAt": 3, "actions": 1, "x": [{}],
                        "startedAt": "1970-01-01T00:00:01Z", "actions" : [ ] }"#;
        let run = ReceivedRun::read(body).unwrap();
        assert_eq!(run.started_at, Some(Timestamp::from_ms(1_000)));
        assert!(run.journal.into_actions().is_empty());
        assert_eq!(
            ReceivedRun::read(r#"{"actions":[]}"#).unwrap().started_at,
            None
        );
    }
}
