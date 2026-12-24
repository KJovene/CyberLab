use std::rc::Rc;

use super::{CommandRegistry, CommandResult, launch};
use crate::events::{EventLog, GameEvent};
use crate::limits::{
    Budget, CHARACTERS_PER_UNIT, Interruption, LimitExceeded, LineWork, Nesting, cost,
};
use crate::mission::{Game, Hint};
use crate::services::{ConnectError, Connection};
use crate::shell::{
    Authentications, Environment, History, Mode, NewShell, PipeElement, ShellStack, ShellState,
};
use crate::vfs::{Credentials, Vfs, VfsError};
use crate::world::{Host, HttpRequest, HttpResponse, Pid, ProcessTable, Signal, World};

/// Travail compté pour chaque argument lu, en plus de ses caractères.
const WORD_COST: u64 = 2;

/// Ce que partagent toutes les commandes d'une ligne.
pub(crate) struct LineContext<'a> {
    pub(crate) registry: &'a CommandRegistry,
    pub(crate) world: &'a mut World,
    pub(crate) events: &'a mut EventLog,
    pub(crate) game: &'a Game,
    pub(crate) history: &'a History,
    pub(crate) stack: &'a mut ShellStack,
    pub(crate) budget: &'a dyn Budget,
    pub(crate) work: &'a mut LineWork,
}

impl LineContext<'_> {
    /// Compte un travail sur `characters` caractères : voir [`LineWork::charge_uncounted`]. Le budget est vérifié avec lui,
    /// après quelques millisecondes de ce travail.
    pub(crate) fn charge_uncounted(&mut self, characters: u64) -> Result<(), Interruption> {
        self.work.charge_uncounted(characters)?;
        if self.work.is_check_due() {
            self.budget.check()?;
        }
        Ok(())
    }

    /// Le même contexte, prêté le temps d'une commande.
    pub(crate) fn reborrow(&mut self) -> LineContext<'_> {
        LineContext {
            registry: self.registry,
            world: self.world,
            events: self.events,
            game: self.game,
            history: self.history,
            stack: self.stack,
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
    /// Lancée par un autre programme (`sudo`), et non par le shell.
    pub(crate) is_run_by_program: bool,
    /// Le tube dont elle est une commande.
    pub(crate) pipe: Option<PipeElement<'a>>,
    pub(crate) nesting: Nesting,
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

    /// Lancée par un autre programme, comme `sudo` : ce n'est pas la commande interne de bash du même nom.
    pub(super) fn is_run_by_program(&self) -> bool {
        self.call.is_run_by_program
    }

    /// Le tube dont elle est directement une commande ; `None` sans tube.
    pub(super) fn pipe(&self) -> Option<PipeElement<'a>> {
        self.call.pipe
    }

    pub fn world(&self) -> &World {
        self.line.world
    }

    /// Machine où la commande s'exécute.
    pub fn host(&self) -> &Host {
        self.line.world.host(self.shell.host())
    }

    pub(super) fn processes_mut(&mut self) -> &mut ProcessTable {
        self.line.world.host_mut(self.shell.host()).processes_mut()
    }

    /// Heure du monde, en millisecondes depuis 1970.
    pub fn now_ms(&self) -> i64 {
        self.line.world.clock().now_ms()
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

    pub fn environment_mut(&mut self) -> Result<&mut Environment, Interruption> {
        self.shell.environment_mut(self.line.work)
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

    /// Numéro du shell ; `None` quand la table des processus était pleine à son ouverture.
    pub(super) fn shell_pid(&self) -> Option<Pid> {
        self.shell.pid()
    }

    /// Terminal du shell, sans `/dev/` : `pts/0`.
    pub(super) fn terminal(&self) -> &str {
        self.shell.terminal()
    }

    /// Le shell a été ouvert par `su -` ou `sudo -i`.
    pub(super) fn is_login_shell(&self) -> bool {
        self.shell.is_login_shell()
    }

    /// Passe, à la fin de la ligne, dans le shell d'un autre utilisateur. Le texte rendu est un avertissement, vide le
    /// plus souvent.
    pub(super) fn switch_user(&mut self, new: NewShell) -> Result<String, LimitExceeded> {
        let (shell, warning) = self.shell.switch_user(new, self.line.world)?;
        self.line.stack.open(shell);
        Ok(warning)
    }

    /// Ferme le shell ; faux si c'est celui du terminal du joueur, qui reste ouvert.
    pub(super) fn close_shell(&mut self) -> bool {
        self.line.stack.close_current(self.shell, self.line.world)
    }

    /// Profondeur du shell dont ce processus fait partie, 0 pour le terminal du joueur ; `None` s'il n'est à aucun.
    pub(super) fn shell_depth_of(&self, pid: Pid) -> Option<usize> {
        self.line.stack.depth_of(pid)
    }

    /// Ferme les shells ouverts à partir de `depth`, tués par `signal` : la ligne s'arrêtera après cette commande.
    pub(super) fn kill_shells_from(&mut self, depth: usize, signal: Signal) {
        let line = &mut self.line;
        line.stack.kill_from(depth, signal, self.shell, line.world);
    }

    /// Donne les lignes suivantes à `mode`, qui y répondra avec l'identité de cette commande.
    pub(crate) fn read_lines(&mut self, mode: Box<dyn Mode>) {
        let credentials = Rc::clone(self.shell.credentials());
        self.line
            .stack
            .read_lines(mode, credentials, self.call.nesting);
    }

    /// Authentifications de `sudo` dans ce shell.
    pub(super) fn authentications(&mut self) -> &mut Authentications {
        self.line.stack.authentications()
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

    /// À appeler dans toute boucle dont le joueur choisit la longueur.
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

    /// Compte un travail sur `characters` caractères que le moteur TypeScript fait sans le compter : la ligne s'arrête si
    /// elle le répète trop.
    pub(super) fn charge_uncounted(&mut self, characters: u64) -> Result<(), Interruption> {
        self.line.charge_uncounted(characters)
    }

    /// Le même compte, quand la commande ne peut pas s'arrêter là : la ligne s'arrête au travail suivant.
    pub(super) fn note_uncounted(&mut self, characters: u64) {
        self.line.work.note_uncounted(characters);
    }

    /// Travail que la référence ne compte pas et que la ligne peut encore faire.
    #[cfg(test)]
    pub(crate) fn uncounted_left(&self) -> u64 {
        self.line.work.uncounted_left()
    }

    /// Compte la lecture des arguments, que des messages d'erreur citent en entier : voir [`Self::charge_uncounted`]. À
    /// appeler avant de les lire.
    pub(super) fn charge_arguments(&mut self) -> Result<(), Interruption> {
        let words = self.arguments().iter();
        let work = words.map(|word| WORD_COST + 2 * cost::copied(word.len()));
        self.charge_uncounted(work.sum())
    }

    /// Lance une autre commande dans le même shell, avec les mêmes limites ; `None` si elle n'existe pas. Sa sortie
    /// revient à la commande qui l'a lancée ; une interruption arrête les deux.
    pub fn run_command(
        &mut self,
        name: &str,
        arguments: &[String],
    ) -> Result<Option<CommandResult>, Interruption> {
        self.run_program(name, arguments, self.is_alone_on_line())
    }

    /// Comme `run_command`, avec l'identité de `user` le temps de la commande.
    pub(super) fn run_command_as(
        &mut self,
        user: Credentials,
        name: &str,
        arguments: &[String],
        is_alone_on_line: bool,
    ) -> Result<Option<CommandResult>, Interruption> {
        let own = self.shell.replace_credentials(Rc::new(user));
        let result = self.run_program(name, arguments, is_alone_on_line);
        self.shell.replace_credentials(own);
        result
    }

    fn run_program(
        &mut self,
        name: &str,
        arguments: &[String],
        is_alone_on_line: bool,
    ) -> Result<Option<CommandResult>, Interruption> {
        self.check_budget()?;
        if let Some(unported) = self.line.registry.unported(name) {
            return Err(Interruption::Unported(unported));
        }
        let Some(command) = self.line.registry.get(name) else {
            return Ok(None);
        };
        self.emit(GameEvent::CommandRun {
            name: name.to_owned(),
        });
        let call = CommandCall {
            arguments,
            is_alone_on_line,
            is_run_by_program: true,
            nesting: self.call.nesting.deeper()?,
            ..self.call
        };
        let mut context = CommandContext::new(call, self.shell, self.line.reborrow());
        launch(command, &mut context).map(Some)
    }

    pub fn emit(&mut self, event: GameEvent) {
        self.line.events.emit(event);
    }

    /// Chemin absolu d'un fichier désigné comme sur la ligne de commande.
    pub fn resolve(&mut self, name: &str) -> String {
        let mut work = 0;
        let path = self.resolve_counting(name, &mut work);
        self.note_uncounted(work);
        path
    }

    /// Comme `resolve`, en laissant à l'appelant le soin de compter le travail, ajouté à `work`.
    pub(super) fn resolve_counting(&self, name: &str, work: &mut u64) -> String {
        self.shell.resolve(name, work)
    }

    /// Lit un fichier désigné comme sur la ligne de commande, avec les droits de l'utilisateur.
    pub fn read_file(&mut self, name: &str) -> Result<String, VfsError> {
        let path = self.resolve(name);
        let line = &mut self.line;
        let text = (self.shell).read_file(name, path, line.world, line.events)?;
        line.work
            .note_uncounted(cost::copied(text.len()) + cost::measured(text.len()));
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
        let line = &mut self.line;
        let mut work = 0;
        let response = connection.send_http(request, line.world, line.events, &mut work);
        line.work.note_uncounted(work);
        response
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
