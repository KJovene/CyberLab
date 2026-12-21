use serde::Serialize;

/// Fait survenu dans le monde simulé. Le JSON est celui du moteur TypeScript, auquel le corpus le compare.
///
/// `host` est l'adresse IP de la machine, `path` le chemin absolu tel que la commande l'a résolu (liens non
/// suivis). Une opération sur des fichiers émet un événement par nœud ; écrire dans `/dev/null` n'en émet pas.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(
    tag = "type",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum GameEvent {
    CommandRun {
        name: String,
    },
    /// Contenu lu par une commande ou une redirection.
    FileRead {
        host: String,
        path: String,
    },
    /// Fichier, dossier ou lien qui n'existait pas (aussi le nouveau chemin d'un nœud déplacé).
    FileCreated {
        host: String,
        path: String,
    },
    /// Nœud existant réécrit, complété ou remplacé, même à l'identique.
    FileModified {
        host: String,
        path: String,
    },
    /// Nœud retiré (aussi l'ancien chemin d'un nœud déplacé).
    FileDeleted {
        host: String,
        path: String,
    },
    /// Copie par `cp`, émise après la lecture de `from` et l'écriture de `to`.
    FileCopied {
        host: String,
        from: String,
        to: String,
    },
    /// Fichier surveillé par la mission dont le nouveau contenu vérifie le test `check`.
    FileMatched {
        host: String,
        path: String,
        check: String,
    },
    HostDiscovered {
        host: String,
    },
    /// `ping` vers une adresse connue ; `replied` : la machine a répondu.
    PingSent {
        host: String,
        replied: bool,
    },
    PortDiscovered {
        host: String,
        port: u16,
    },
    HttpRequest {
        host: String,
        port: u16,
        method: String,
        path: String,
        status: u16,
    },
    LoginSuccess {
        host: String,
        service: String,
        user: String,
        /// Méthode acceptée par sshd ; absente pour les autres services.
        #[serde(skip_serializing_if = "Option::is_none")]
        method: Option<LoginMethod>,
    },
    /// `chmod`, `chown` ou `chgrp` réussi : nouvel état du fichier.
    PermChanged {
        host: String,
        path: String,
        mode: u32,
        owner: String,
        group: String,
    },
    UserSwitched {
        host: String,
        from: String,
        to: String,
        via: SwitchCommand,
    },
    /// Processus terminé par un signal du joueur (`signal` : nom sans `SIG`).
    ProcessKilled {
        host: String,
        pid: u32,
        command: String,
        signal: String,
    },
    /// Processus tué puis relancé, avec un nouveau numéro.
    ProcessRespawned {
        host: String,
        pid: u32,
        command: String,
        user: String,
    },
    /// Unité systemd dont l'état change (`service` : nom sans `.service`).
    ServiceChanged {
        host: String,
        service: String,
        action: ServiceAction,
        state: ServiceState,
    },
    ScriptRun {
        host: String,
        path: String,
        user: String,
    },
    /// Fin du dernier script ouvert de même chemin : les événements entre les deux viennent de lui.
    ScriptEnded {
        host: String,
        path: String,
        user: String,
    },
    FlagSubmitted {
        correct: bool,
    },
    HintUsed {
        objective_id: String,
        level: u8,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum LoginMethod {
    Password,
    PublicKey,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum SwitchCommand {
    Su,
    Sudo,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ServiceAction {
    Start,
    Stop,
    Restart,
    /// Processus principal tué.
    Killed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ServiceState {
    Active,
    Inactive,
    Failed,
}
