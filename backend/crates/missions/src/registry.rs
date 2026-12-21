use std::sync::LazyLock;

use cyberlab_engine::mission::Mission;

use crate::catalogue::MissionCard;
use crate::initiation;

/// Missions disponibles, dans l'ordre du catalogue.
pub struct MissionRegistry {
    entries: Vec<Entry>,
}

struct Entry {
    mission: &'static dyn Mission,
    card: MissionCard,
}

static REGISTRY: LazyLock<MissionRegistry> = LazyLock::new(|| MissionRegistry {
    entries: vec![Entry {
        mission: &initiation::MISSION,
        card: initiation::CARD,
    }],
});

/// Toutes les missions du jeu.
pub fn registry() -> &'static MissionRegistry {
    &REGISTRY
}

impl MissionRegistry {
    pub fn get(&self, id: &str) -> Option<&'static dyn Mission> {
        self.entry(id).map(|entry| entry.mission)
    }

    pub fn all(&self) -> impl Iterator<Item = &'static dyn Mission> {
        self.entries.iter().map(|entry| entry.mission)
    }

    /// Fiche de présentation d'une mission.
    pub fn card(&self, id: &str) -> Option<&MissionCard> {
        self.entry(id).map(|entry| &entry.card)
    }

    fn entry(&self, id: &str) -> Option<&Entry> {
        self.entries.iter().find(|entry| entry.mission.id() == id)
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;

    use serde_json::json;

    use super::*;

    #[test]
    fn chaque_mission_a_un_identifiant_unique_et_une_fiche() {
        let ids: Vec<&str> = registry().all().map(|mission| mission.id()).collect();
        let unique: BTreeSet<&str> = ids.iter().copied().collect();
        assert_eq!(unique.len(), ids.len());
        for id in ids {
            let card = registry().card(id).unwrap();
            assert!((1..=8).contains(&card.tags().len()), "{id}");
            assert!(!card.scope().is_empty(), "{id}");
        }
        assert!(registry().get("absente").is_none() && registry().card("absente").is_none());
    }

    #[test]
    fn la_fiche_decrit_la_mission_en_json() {
        let card = json!(registry().card("initiation").unwrap());
        assert_eq!(card["title"], "Premier contact");
        assert_eq!(card["topic"]["id"], "decouverte");
        assert_eq!(card["level"], json!({ "id": 1, "label": "Débutant" }));
        assert_eq!(
            card["format"],
            json!({ "id": "scenario", "label": "Scénario" })
        );
        assert_eq!(card["scope"], json!(["10.10.0.10"]));
        let tags = card["tags"].as_array().unwrap();
        assert_eq!(tags.len(), 7);
        assert_eq!(tags[5]["id"], "nmap");
        assert_eq!(tags[5]["kind"], "tool");
    }
}
