use super::{CommandRegistry, CommandResult, launch};
use crate::events::{EventLog, GameEvent};
use crate::limits::{Interruption, LineLimits};
use crate::mission::{Game, Hint};
use crate::services::{ConnectError, Connection};
use crate::session::Session;
use crate::vfs::{Vfs, VfsError};
use crate::world::{HttpRequest, HttpResponse, World};

/// Ce qu'une commande reçoit pour s'exécuter : ses arguments, les autres commandes, la session qui la lance, le
/// monde, la partie et les limites de la ligne.
pub struct CommandContext<'a> {
    arguments: &'a [String],
    registry: &'a CommandRegistry,
    session: &'a mut Session,
    world: &'a mut World,
    events: &'a mut EventLog,
    game: &'a Game,
    limits: &'a LineLimits<'a>,
}

impl<'a> CommandContext<'a> {
    pub(crate) fn new(
        arguments: &'a [String],
        registry: &'a CommandRegistry,
        session: &'a mut Session,
        world: &'a mut World,
        events: &'a mut EventLog,
        game: &'a Game,
        limits: &'a LineLimits<'a>,
    ) -> Self {
        Self {
            arguments,
            registry,
            session,
            world,
            events,
            game,
            limits,
        }
    }

    /// Arguments, sans le nom de la commande.
    pub fn arguments(&self) -> &'a [String] {
        self.arguments
    }

    pub fn world(&self) -> &World {
        self.world
    }

    pub(crate) fn limits(&self) -> &'a LineLimits<'a> {
        self.limits
    }

    /// Lance une autre commande dans la même session, avec les mêmes limites ; `None` si elle n'existe pas. Sa sortie
    /// revient à la commande qui l'a lancée ; une interruption arrête les deux.
    pub fn run_command(
        &mut self,
        name: &str,
        arguments: &[String],
    ) -> Result<Option<CommandResult>, Interruption> {
        self.limits.check_budget()?;
        let Some(command) = self.registry.get(name) else {
            return Ok(None);
        };
        self.emit(GameEvent::CommandRun {
            name: name.to_owned(),
        });
        let mut context = CommandContext::new(
            arguments,
            self.registry,
            self.session,
            self.world,
            self.events,
            self.game,
            self.limits,
        );
        launch(command, &mut context).map(Some)
    }

    /// Change le dossier courant de la session : `directory` est un chemin absolu, déjà vérifié.
    pub fn change_directory(&mut self, directory: String) {
        self.session.change_directory(directory);
    }

    pub fn emit(&mut self, event: GameEvent) {
        self.events.emit(event);
    }

    /// Lit un fichier désigné comme sur la ligne de commande, avec les droits de l'utilisateur.
    pub fn read_file(&mut self, name: &str) -> Result<String, VfsError> {
        let session = &*self.session;
        let host = self.world.host(session.host());
        let path = Vfs::resolve(session.directory(), name, session.home());
        let who = session.credentials();
        host.files().check_trailing_slash(name, &path, who)?;
        let text = host.files().read(&path, who)?.to_owned();
        let event = GameEvent::FileRead {
            host: host.ip().to_owned(),
            path,
        };
        self.events.emit(event);
        Ok(text)
    }

    /// Se connecte à un port d'une machine, depuis celle de la session.
    pub fn connect(&self, target: &str, port: u16) -> Result<Connection, ConnectError> {
        Connection::open(self.world, target, port, self.session.host())
    }

    /// Envoie une requête HTTP ; `None` si le service ne parle pas HTTP.
    pub fn send_http(
        &mut self,
        connection: &Connection,
        request: &HttpRequest,
    ) -> Option<HttpResponse> {
        connection.send_http(request, self.world, self.events)
    }

    /// Propose un flag ; vrai s'il est juste.
    pub fn submit_flag(&mut self, flag: &str) -> bool {
        self.game.submit_flag(flag, self.events)
    }

    /// Indice suivant ; `None` si tous les objectifs sont remplis.
    pub fn request_hint(&mut self) -> Option<Hint> {
        self.game.request_hint(self.events)
    }
}
