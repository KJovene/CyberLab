/**
 * Familles de commandes affichées par `help` : chaque commande de CyberLab (et le mot-clé `for`) figure
 * dans une seule famille, dans un ordre pensé pour un débutant (les plus utiles d'abord).
 */
export const FAMILIES: { title: string; names: string[] }[] = [
  {
    title: "Fichiers",
    names: [
      "ls", "cd", "pwd", "tree", "cat", "less", "more", "touch", "mkdir", "cp", "mv", "rm", "rmdir", "ln",
      "find", "file", "stat", "du", "df", "realpath", "basename", "dirname", "strings", "xxd",
      "md5sum", "sha1sum", "sha256sum", "split",
    ],
  },
  {
    title: "Texte",
    names: [
      "echo", "printf", "head", "tail", "grep", "sed", "awk", "cut", "sort", "uniq", "wc", "tr", "tee",
      "xargs", "diff", "comm", "paste", "column", "nl", "rev", "seq", "base64",
    ],
  },
  {
    title: "Droits et comptes",
    names: ["whoami", "id", "groups", "chmod", "chown", "chgrp", "umask", "sudo", "su", "who", "w", "last"],
  },
  {
    title: "Processus et système",
    names: [
      "ps", "kill", "pkill", "pgrep", "top", "htop", "systemctl", "journalctl", "crontab", "uname",
      "hostname", "uptime", "date", "which", "whereis", "watch",
    ],
  },
  {
    title: "Réseau",
    names: ["ping", "nmap", "curl", "nc", "ssh", "ftp", "ip", "ifconfig", "ss", "netstat"],
  },
  {
    title: "Shell",
    names: [
      "help", "man", "history", "clear", "env", "export", "unset", "set", "type", "test", "[", "true",
      "false", ":", "for", "bash", "sh", "source", ".", "exit",
    ],
  },
  {
    title: "Missions",
    names: ["submit", "hint", "python", "python3", "node"],
  },
];
