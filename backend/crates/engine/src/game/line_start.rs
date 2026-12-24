use crate::events::{EventLog, EventMark};
use crate::shell::{Session, SessionStart};
use crate::world::World;

/// Ce qu'une ligne peut changer dans une partie, avant qu'elle s'exécute.
///
/// Le monde est copié, mais ses fichiers sont partagés avec la copie : seuls ceux que la ligne change sont recopiés. Les
/// événements et l'historique ne font que s'allonger : leur longueur suffit.
pub(super) struct LineStart {
    world: World,
    session: SessionStart,
    events: EventMark,
}

impl LineStart {
    pub(super) fn of(world: &World, session: &Session, events: &EventLog) -> Self {
        Self {
            world: world.clone(),
            session: session.before_line(),
            events: events.mark(),
        }
    }

    pub(super) fn give_back(self, world: &mut World, session: &mut Session, events: &mut EventLog) {
        *world = self.world;
        session.go_back(self.session);
        events.go_back(self.events);
    }
}
