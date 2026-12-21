use super::{CommandRegistry, CommandResult, launch};
use crate::events::{EventLog, GameEvent};
use crate::limits::{Budget, Interruption, LineWork};
use crate::mission::{Game, Hint};
use crate::services::{ConnectError, Connection};
use crate::shell::{Environment, History, ShellState};
use crate::vfs::{Credentials, Vfs, VfsError};
use crate::world::{Host, HttpRequest, HttpResponse, World};

/// Caractères de texte lus ou écrits pour une unité de travail.
pub(super) const CHARACTERS_PER_UNIT: u64 = 256;

/// Ce que partagent toutes les commandes d'une ligne.
pub(crate) struct LineContext<'a> {
    pub(crate) registry: &'a CommandRegistry,
    pub(crate) world: &'a mut World,
    pub(crate) events: &'a mut EventLog,
    pub(crate) game: &'a Game,
    pub(crate) history: &'a History,
    pub(crate) budget: &'a dyn Budget,
    pub(crate) work: &'a mut LineWork,
}

impl LineContext<'_> {
    /// Le même contexte, prêté le temps d'une commande.
    pub(crate) fn reborrow(&mut self) -> LineContext<'_> {
        LineContext {
            registry: self.registry,
            world: self.world,
            events: self.events,
            game: self.game,
            history: self.history,
            budget: self.budget,
            work: self.work,
        }
    }
}

/// Ce qui est propre au lancement d'une commande.
#[derive(Debug, Clone, Copy)]
pub(crate) struct CommandCall<'a> {
    /// Sans le nom de la commande.
    pub(crate) arguments: &'a [String],
    pub(crate) stdin: &'a str,
    pub(crate) is_stdin_terminal: bool,
    pub(crate) is_alone_on_line: bool,
    pub(crate) is_in_subshell: bool,
}

/// Ce qu'une commande reçoit pour s'exécuter : ses arguments et son entrée, le shell qui la lance, le monde, la partie et
/// les limites de la ligne.
pub struct CommandContext<'a> {
    call: CommandCall<'a>,
    shell: &'a mut ShellState,
    line: LineContext<'a>,
}

impl<'a> CommandContext<'a> {
    pub(crate) fn new(
        call: CommandCall<'a>,
        shell: &'a mut ShellState,
        line: LineContext<'a>,
    ) -> Self {
        Self { call, shell, line }
    }

    /// Arguments, sans le nom de la commande.
    pub fn arguments(&self) -> &'a [String] {
        self.call.arguments
    }

    /// Entrée standard : un tube ou un fichier, vide au terminal.
    pub fn stdin(&self) -> &'a str {
        self.call.stdin
    }

    pub fn is_stdin_terminal(&self) -> bool {
        self.call.is_stdin_terminal
    }

    /// Seule sur la ligne tapée, sans tube, redirection ni affectation : elle peut lire les lignes suivantes.
    pub fn is_alone_on_line(&self) -> bool {
        self.call.is_alone_on_line
    }

    /// Dans un tube ou un `$(…)` : ce qu'elle change dans le shell est perdu.
    pub fn is_in_subshell(&self) -> bool {
        self.call.is_in_subshell
    }

    pub fn world(&self) -> &World {
        self.line.world
    }

    /// Machine où la commande s'exécute.
    pub fn host(&self) -> &Host {
        self.line.world.host(self.shell.host())
    }

    pub fn files(&self) -> &Vfs {
        self.host().files()
    }

    /// Identité de la commande.
    pub fn credentials(&self) -> &Credentials {
        self.shell.credentials()
    }

    pub fn environment(&self) -> &Environment {
        self.shell.environment()
    }

    pub fn environment_mut(&mut self) -> &mut Environment {
        self.shell.environment_mut()
    }

    /// `$?` : code de la commande précédente.
    pub fn last_status(&self) -> u8 {
        self.shell.last_status()
    }

    /// Dossier courant.
    pub fn directory(&self) -> &str {
        self.shell.directory()
    }

    /// Numéro du dossier courant, s'il a été atteint par `cd`.
    pub(super) fn directory_ino(&self) -> Option<u64> {
        self.shell.directory_ino()
    }

    /// Change le dossier courant : `directory` est un chemin absolu, déjà vérifié, et `ino` son numéro.
    pub fn change_directory(&mut self, directory: String, ino: u64) {
        self.shell.change_directory(directory, ino);
    }

    /// Droits retirés aux fichiers créés.
    pub fn umask(&self) -> u32 {
        self.shell.umask()
    }

    pub fn set_umask(&mut self, umask: u32) {
        self.shell.set_umask(umask);
    }

    /// Lignes déjà tapées, celle-ci comprise.
    pub fn history(&self) -> &[String] {
        self.line.history.entries()
    }

    pub(super) fn registry(&self) -> &CommandRegistry {
        self.line.registry
    }

    /// À appeler dans toute boucle dont le joueur choisit la longueur. Sans effet en jeu.
    pub fn check_budget(&self) -> Result<(), Interruption> {
        self.line.budget.check()
    }

    /// Dépense `units` unités du travail de la ligne ; faux quand il est épuisé. La commande s'arrête alors avec un
    /// message, en jeu comme au rejeu.
    pub fn spend_work(&mut self, units: u64) -> bool {
        let line = &mut self.line;
        let host = self.shell.host();
        line.work.spend(units, line.events, line.world, host)
    }

    /// Dépense le travail de `characters` caractères lus.
    pub fn spend_text_work(&mut self, characters: u64) -> bool {
        self.spend_work(1 + characters / CHARACTERS_PER_UNIT)
    }

    /// Lance une autre commande dans le même shell, avec les mêmes limites ; `None` si elle n'existe pas. Sa sortie
    /// revient à la commande qui l'a lancée ; une interruption arrête les deux.
    pub fn run_command(
        &mut self,
        name: &str,
        arguments: &[String],
    ) -> Result<Option<CommandResult>, Interruption> {
        self.check_budget()?;
        let Some(command) = self.line.registry.get(name) else {
            return Ok(None);
        };
        self.emit(GameEvent::CommandRun {
            name: name.to_owned(),
        });
        let call = CommandCall {
            arguments,
            ..self.call
        };
        let mut context = CommandContext::new(call, self.shell, self.line.reborrow());
        launch(command, &mut context).map(Some)
    }

    pub fn emit(&mut self, event: GameEvent) {
        self.line.events.emit(event);
    }

    /// Chemin absolu d'un fichier désigné comme sur la ligne de commande.
    pub fn resolve(&self, name: &str) -> String {
        Vfs::resolve(self.shell.directory(), name, self.shell.home())
    }

    /// Lit un fichier désigné comme sur la ligne de commande, avec les droits de l'utilisateur.
    pub fn read_file(&mut self, name: &str) -> Result<String, VfsError> {
        let path = self.resolve(name);
        let who = self.credentials();
        let host = self.host();
        host.files().check_trailing_slash(name, &path, who)?;
        let text = host.files().read(&path, who)?.to_owned();
        let event = GameEvent::FileRead {
            host: host.ip().to_owned(),
            path,
        };
        self.emit(event);
        Ok(text)
    }

    /// Se connecte à un port d'une machine, depuis celle du shell.
    pub fn connect(&self, target: &str, port: u16) -> Result<Connection, ConnectError> {
        Connection::open(self.line.world, target, port, self.shell.host())
    }

    /// Envoie une requête HTTP ; `None` si le service ne parle pas HTTP.
    pub fn send_http(
        &mut self,
        connection: &Connection,
        request: &HttpRequest,
    ) -> Option<HttpResponse> {
        connection.send_http(request, self.line.world, self.line.events)
    }

    /// Propose un flag ; vrai s'il est juste.
    pub fn submit_flag(&mut self, flag: &str) -> bool {
        self.line.game.submit_flag(flag, self.line.events)
    }

    /// Indice suivant ; `None` si tous les objectifs sont remplis.
    pub fn request_hint(&mut self) -> Option<Hint> {
        self.line.game.request_hint(self.line.events)
    }
}
