use serde::Serialize;

/// Outil ou notion qu'une mission fait pratiquer. Une mission en cite de 1 à 8, choisis dans cette liste.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
pub struct Tag {
    id: &'static str,
    label: &'static str,
    kind: TagKind,
    /// Autres mots qui y mènent dans la recherche, en minuscules et sans accents.
    synonyms: &'static [&'static str],
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "typescript", derive(ts_rs::TS))]
#[serde(rename_all = "lowercase")]
pub enum TagKind {
    Tool,
    Notion,
}

impl Tag {
    pub const NMAP: Self = Self::tool(
        "nmap",
        "nmap",
        &["scan de ports", "scanner de ports", "port scan"],
    );
    pub const CURL: Self = Self::tool("curl", "curl", &["wget", "client http"]);
    pub const FTP: Self = Self::tool("ftp", "FTP", &["vsftpd", "transfert de fichiers"]);
    pub const SSH: Self = Self::tool("ssh", "SSH", &["openssh", "sshd", "connexion a distance"]);
    pub const FIND: Self = Self::tool("find", "find", &["locate", "chercher un fichier"]);
    pub const GREP: Self = Self::tool("grep", "grep", &["egrep", "chercher un motif"]);
    pub const AWK: Self = Self::tool("awk", "awk", &["gawk", "cut"]);
    pub const SED: Self = Self::tool("sed", "sed", &["tr", "remplacer", "substitution"]);
    pub const SORT: Self = Self::tool("sort", "sort et uniq", &["uniq", "trier", "classement"]);
    pub const SHA256SUM: Self = Self::tool(
        "sha256sum",
        "sha256sum",
        &["sha256", "md5sum", "somme de controle"],
    );
    pub const CHMOD: Self = Self::tool("chmod", "chmod et chown", &["chown", "chgrp", "umask"]);
    pub const SUDO: Self = Self::tool(
        "sudo",
        "sudo",
        &["su", "root", "superutilisateur", "sudoers"],
    );
    pub const PS: Self = Self::tool("ps", "ps", &["top", "htop", "pgrep"]);
    pub const KILL: Self = Self::tool("kill", "kill", &["pkill", "killall", "signal"]);
    pub const PING: Self = Self::tool("ping", "ping", &["icmp", "joignable", "injoignable"]);
    pub const BASH: Self = Self::tool("bash", "bash", &["shell", "sh"]);
    pub const RECONNAISSANCE: Self = Self::notion(
        "reconnaissance",
        "Reconnaissance",
        &[
            "recon",
            "enumeration",
            "cartographie",
            "decouverte des services",
            "version des services",
        ],
    );
    pub const HTTP: Self = Self::notion(
        "http",
        "Requêtes HTTP",
        &["web", "requete", "get", "post", "formulaire"],
    );
    pub const INFORMATION_LEAK: Self = Self::notion(
        "fuite-information",
        "Fuite d'information",
        &[
            "information disclosure",
            "commentaire html",
            "code source",
            "secret expose",
        ],
    );
    pub const EXPOSED_FILES: Self = Self::notion(
        "fichiers-exposes",
        "Fichiers exposés",
        &[
            "sauvegarde exposee",
            "directory listing",
            "index of",
            "fichier oublie",
            "ftp anonyme",
        ],
    );
    pub const WEAK_CREDENTIALS: Self = Self::notion(
        "identifiants-faibles",
        "Identifiants faibles",
        &[
            "mot de passe",
            "mot de passe faible",
            "mot de passe par defaut",
            "identifiants par defaut",
            "default credentials",
            "mdp",
            "password",
        ],
    );
    pub const SSH_KEYS: Self = Self::notion(
        "cles-ssh",
        "Clés SSH",
        &["cle ssh", "authorized_keys", "id_rsa", "cle privee"],
    );
    pub const SECURITY_HEADERS: Self = Self::notion(
        "en-tetes-securite",
        "En-têtes de sécurité",
        &[
            "x-frame-options",
            "csp",
            "content-security-policy",
            "clickjacking",
            "headers",
        ],
    );
    pub const HARDENING: Self = Self::notion(
        "durcissement",
        "Durcissement",
        &[
            "hardening",
            "correction",
            "corriger une faille",
            "securiser",
            "configuration",
        ],
    );
    pub const FILE_TREE: Self = Self::notion(
        "arborescence",
        "Arborescence et fichiers",
        &[
            "navigation",
            "ls",
            "cd",
            "chemin",
            "dossier",
            "fichier cache",
        ],
    );
    pub const LOGS: Self = Self::notion(
        "journaux",
        "Journaux",
        &[
            "logs",
            "log",
            "auth.log",
            "syslog",
            "/var/log",
            "journalctl",
        ],
    );
    pub const BRUTE_FORCE: Self = Self::notion(
        "force-brute",
        "Force brute",
        &[
            "brute force",
            "bruteforce",
            "failed password",
            "echecs de connexion",
            "fail2ban",
        ],
    );
    pub const PIPES: Self = Self::notion(
        "tubes",
        "Tubes et redirections",
        &["tube", "pipe", "pipeline", "redirection", "xargs"],
    );
    pub const DATA_EXTRACTION: Self = Self::notion(
        "extraction-donnees",
        "Extraction de données",
        &["csv", "colonnes", "champs", "filtrer", "extraire", "parser"],
    );
    pub const PERMISSIONS: Self = Self::notion(
        "droits",
        "Droits et propriétaires",
        &[
            "permissions",
            "proprietaire",
            "groupe",
            "moindre privilege",
            "rwx",
        ],
    );
    pub const PROCESSES: Self = Self::notion(
        "processus",
        "Processus",
        &["pid", "ppid", "cpu", "tuer un processus"],
    );
    pub const SCHEDULED_TASKS: Self = Self::notion(
        "taches-planifiees",
        "Tâches planifiées",
        &["cron", "crontab", "planification", "/etc/cron.d"],
    );
    pub const SERVICES: Self = Self::notion(
        "services",
        "Services et ports",
        &[
            "systemctl",
            "systemd",
            "daemon",
            "ports en ecoute",
            "ss",
            "netstat",
        ],
    );
    pub const INTEGRITY: Self = Self::notion(
        "integrite",
        "Intégrité et empreintes",
        &[
            "hash",
            "empreinte",
            "checksum",
            "hachage",
            "fichier corrompu",
        ],
    );
    pub const BACKUPS: Self = Self::notion(
        "sauvegardes",
        "Sauvegarde et restauration",
        &["backup", "restauration", "restaurer", "nas"],
    );
    pub const SCRIPTS: Self = Self::notion(
        "scripts",
        "Scripts et boucles",
        &[
            "script",
            "script shell",
            "boucle",
            "for",
            "automatisation",
            "code de retour",
            "shebang",
        ],
    );

    const fn tool(
        id: &'static str,
        label: &'static str,
        synonyms: &'static [&'static str],
    ) -> Self {
        Self {
            id,
            label,
            kind: TagKind::Tool,
            synonyms,
        }
    }

    const fn notion(
        id: &'static str,
        label: &'static str,
        synonyms: &'static [&'static str],
    ) -> Self {
        Self {
            id,
            label,
            kind: TagKind::Notion,
            synonyms,
        }
    }

    pub fn id(&self) -> &'static str {
        self.id
    }
}
