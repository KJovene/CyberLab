/**
 * Vocabulaire contrôlé des étiquettes : les outils et notions qu'une mission fait pratiquer.
 * Une mission en déclare de 1 à 8 (`MissionDefinition.etiquettes`), choisies d'après ce que le joueur fait
 * réellement (commandes des indices, notions du débrief). Pour une nouvelle mission : réutiliser une entrée
 * existante si possible, sinon en ajouter une ici (identifiant kebab-case ASCII, libellé affiché en français,
 * synonymes en minuscules sans accents, que la recherche ramène à l'étiquette).
 */

export type EtiquetteType = "outil" | "notion";

const DEFS = [
  // Outils (commandes et logiciels).
  { id: "nmap", label: "nmap", type: "outil", synonymes: ["scan de ports", "scanner de ports", "port scan"] },
  { id: "curl", label: "curl", type: "outil", synonymes: ["wget", "client http"] },
  { id: "ftp", label: "FTP", type: "outil", synonymes: ["vsftpd", "transfert de fichiers"] },
  { id: "ssh", label: "SSH", type: "outil", synonymes: ["openssh", "sshd", "connexion a distance"] },
  { id: "find", label: "find", type: "outil", synonymes: ["locate", "chercher un fichier"] },
  { id: "grep", label: "grep", type: "outil", synonymes: ["egrep", "chercher un motif"] },
  { id: "awk", label: "awk", type: "outil", synonymes: ["gawk", "cut"] },
  { id: "sed", label: "sed", type: "outil", synonymes: ["tr", "remplacer", "substitution"] },
  { id: "sort", label: "sort et uniq", type: "outil", synonymes: ["uniq", "trier", "classement"] },
  { id: "sha256sum", label: "sha256sum", type: "outil", synonymes: ["sha256", "md5sum", "somme de controle"] },
  { id: "chmod", label: "chmod et chown", type: "outil", synonymes: ["chown", "chgrp", "umask"] },
  { id: "sudo", label: "sudo", type: "outil", synonymes: ["su", "root", "superutilisateur", "sudoers"] },
  { id: "ps", label: "ps", type: "outil", synonymes: ["top", "htop", "pgrep"] },
  { id: "kill", label: "kill", type: "outil", synonymes: ["pkill", "killall", "signal"] },
  { id: "ping", label: "ping", type: "outil", synonymes: ["icmp", "joignable", "injoignable"] },
  { id: "bash", label: "bash", type: "outil", synonymes: ["shell", "sh"] },

  // Notions (techniques, failles, savoir-faire).
  {
    id: "reconnaissance",
    label: "Reconnaissance",
    type: "notion",
    synonymes: ["recon", "enumeration", "cartographie", "decouverte des services", "version des services"],
  },
  { id: "http", label: "Requêtes HTTP", type: "notion", synonymes: ["web", "requete", "get", "post", "formulaire"] },
  {
    id: "fuite-information",
    label: "Fuite d'information",
    type: "notion",
    synonymes: ["information disclosure", "commentaire html", "code source", "secret expose"],
  },
  {
    id: "fichiers-exposes",
    label: "Fichiers exposés",
    type: "notion",
    synonymes: ["sauvegarde exposee", "directory listing", "index of", "fichier oublie", "ftp anonyme"],
  },
  {
    id: "identifiants-faibles",
    label: "Identifiants faibles",
    type: "notion",
    synonymes: ["mot de passe", "mot de passe faible", "mot de passe par defaut", "identifiants par defaut", "default credentials", "mdp", "password"],
  },
  { id: "cles-ssh", label: "Clés SSH", type: "notion", synonymes: ["cle ssh", "authorized_keys", "id_rsa", "cle privee"] },
  {
    id: "en-tetes-securite",
    label: "En-têtes de sécurité",
    type: "notion",
    synonymes: ["x-frame-options", "csp", "content-security-policy", "clickjacking", "headers"],
  },
  {
    id: "durcissement",
    label: "Durcissement",
    type: "notion",
    synonymes: ["hardening", "correction", "corriger une faille", "securiser", "configuration"],
  },
  {
    id: "arborescence",
    label: "Arborescence et fichiers",
    type: "notion",
    synonymes: ["navigation", "ls", "cd", "chemin", "dossier", "fichier cache"],
  },
  { id: "journaux", label: "Journaux", type: "notion", synonymes: ["logs", "log", "auth.log", "syslog", "/var/log", "journalctl"] },
  {
    id: "force-brute",
    label: "Force brute",
    type: "notion",
    synonymes: ["brute force", "bruteforce", "failed password", "echecs de connexion", "fail2ban"],
  },
  { id: "tubes", label: "Tubes et redirections", type: "notion", synonymes: ["tube", "pipe", "pipeline", "redirection", "xargs"] },
  {
    id: "extraction-donnees",
    label: "Extraction de données",
    type: "notion",
    synonymes: ["csv", "colonnes", "champs", "filtrer", "extraire", "parser"],
  },
  {
    id: "droits",
    label: "Droits et propriétaires",
    type: "notion",
    synonymes: ["permissions", "proprietaire", "groupe", "moindre privilege", "rwx"],
  },
  { id: "processus", label: "Processus", type: "notion", synonymes: ["pid", "ppid", "cpu", "tuer un processus"] },
  {
    id: "taches-planifiees",
    label: "Tâches planifiées",
    type: "notion",
    synonymes: ["cron", "crontab", "planification", "/etc/cron.d"],
  },
  {
    id: "services",
    label: "Services et ports",
    type: "notion",
    synonymes: ["systemctl", "systemd", "daemon", "ports en ecoute", "ss", "netstat"],
  },
  {
    id: "integrite",
    label: "Intégrité et empreintes",
    type: "notion",
    synonymes: ["hash", "empreinte", "checksum", "hachage", "fichier corrompu"],
  },
  { id: "sauvegardes", label: "Sauvegarde et restauration", type: "notion", synonymes: ["backup", "restauration", "restaurer", "nas"] },
  {
    id: "scripts",
    label: "Scripts et boucles",
    type: "notion",
    synonymes: ["script", "script shell", "boucle", "for", "automatisation", "code de retour", "shebang"],
  },
] as const satisfies readonly { id: string; label: string; type: EtiquetteType; synonymes: readonly string[] }[];

export type EtiquetteId = (typeof DEFS)[number]["id"];

export interface Etiquette {
  id: EtiquetteId;
  label: string;
  type: EtiquetteType;
  /** Autres mots qui mènent à l'étiquette dans la recherche (minuscules, sans accents). */
  synonymes: string[];
}

/** Le vocabulaire : les outils, puis les notions. */
export const ETIQUETTES: Etiquette[] = DEFS.map((d) => ({ ...d, synonymes: [...d.synonymes] }));
