import { DEFAULT_SUDOERS } from "../../engine/world/users";

/** Mission « Processus et services » (parcours Bases Linux, 4) : un processus relancé par cron, sans attaque. */

export const HOST_IP = "10.10.13.10";
export const HOSTNAME = "srv-rendu";
export const HOME = "/home/recrue";
export const PLAYER_PASSWORD = "recrue";
export const FLAG = "CYBERLAB{processeur_enfin_libre}";

export const SUPERVISION_PORT = 8080;
export const SUPERVISION_URL = `http://${HOSTNAME}:${SUPERVISION_PORT}/`;

/** Script de Julien, qui tourne en boucle sans fin. */
export const HOG_SCRIPT = "/opt/miniatures/miniatures.sh";
export const HOG_COMMAND = `/bin/bash ${HOG_SCRIPT}`;
/** Pourcentage de processeur qu'il occupe (`ps`, supervision). */
export const HOG_CPU = 98.7;
/** Tâche planifiée qui le relance chaque minute. */
export const CRON_DIR = "/etc/cron.d";
export const CRON_PATH = `${CRON_DIR}/miniatures`;
/** Crontab personnelle du joueur (`crontab fichier` l'écrit ici). */
export const PLAYER_CRONTAB = "/var/spool/cron/crontabs/recrue";
export const BACKUP_CRON_PATH = `${CRON_DIR}/sauvegarde`;
export const TICKET_PATH = `${HOME}/ticket.txt`;

/** Service de rendu (unité systemd « rendu ») : il attend que le processeur se libère. */
export const RENDER_USER = "rendu";
export const RENDER_PORT = 7070;
export const RENDER_COMMAND = `/opt/rendu/bin/rendu-worker --port ${RENDER_PORT} --file /srv/rendus/file-attente`;

export const HOG_SCRIPT_TXT = `#!/bin/bash
# Miniatures des photos de chantier (Julien, 9 décembre)
# Recrée la miniature de chaque photo de /srv/photos dans /srv/photos/miniatures.
SOURCE=/srv/photos
DEST=/srv/photos/miniatures
while true; do
  for photo in "$SOURCE"/*.jpg; do
    convert "$photo" -resize 320x240 "$DEST/$(basename "$photo")"
  done
  # TODO : s'arrêter quand toutes les miniatures sont faites
done
`;

export const CRON_TXT = `# Miniatures des photos de chantier : relance le script s'il s'est arrêté.
# Installé à la demande de Julien (ticket #2398).
SHELL=/bin/bash
* * * * * recrue pgrep -f miniatures.sh > /dev/null || ${HOG_SCRIPT}
`;

/** Tâche de Debian, présente sur tous les systèmes (vérification des systèmes de fichiers). */
export const E2SCRUB_CRON_PATH = `${CRON_DIR}/e2scrub_all`;
export const E2SCRUB_CRON_TXT = `30 3 * * 0 root test -e /run/systemd/system || SERVICE_MODE=1 /usr/lib/x86_64-linux-gnu/e2fsprogs/e2scrub_all_cron
10 3 * * * root test -e /run/systemd/system || SERVICE_MODE=1 /sbin/e2scrub_all -A -r
`;

export const BACKUP_CRON_TXT = `# Sauvegarde de nuit des rendus vers le NAS
30 2 * * * root /usr/local/bin/sauvegarde-rendus
`;

export const CRONTAB = `# /etc/crontab: system-wide crontab
# Unlike any other crontab you don't have to run the \`crontab'
# command to install the new version when you edit this file
# and files in /etc/cron.d. These files also have username fields,
# that none of the other crontabs do.

SHELL=/bin/sh
PATH=/usr/local/sbin:/usr/local/bin:/sbin:/bin:/usr/sbin:/usr/bin

# Example of job definition:
# .---------------- minute (0 - 59)
# |  .------------- hour (0 - 23)
# |  |  .---------- day of month (1 - 31)
# |  |  |  .------- month (1 - 12) OR jan,feb,mar,apr ...
# |  |  |  |  .---- day of week (0 - 6) (Sunday=0 or 7) OR sun,mon,tue,wed,thu,fri,sat
# |  |  |  |  |
# *  *  *  *  * user-name command to be executed
17 *    * * *   root    cd / && run-parts --report /etc/cron.hourly
25 6    * * *   root    test -x /usr/sbin/anacron || { cd / && run-parts --report /etc/cron.daily; }
`;

export const BACKUP_SCRIPT_TXT = `#!/bin/bash
# Sauvegarde de nuit des rendus vers le NAS (lancée par cron, voir /etc/cron.d/sauvegarde)
rsync -a /srv/rendus/ nas-sauvegarde:/sauvegardes/rendus/
`;

/**
 * Formes exactes de la délégation (aucun joker) : supprimer un fichier de tâche planifiée de /etc/cron.d (chacun
 * est nommé : la délégation ne désigne pas le coupable), et lister les ports avec leur processus.
 */
export const CRON_FILES = [BACKUP_CRON_PATH, E2SCRUB_CRON_PATH, CRON_PATH];
export const SUDO_FORMS = [...CRON_FILES.flatMap((path) => [`/usr/bin/rm ${path}`, `/usr/bin/rm -f ${path}`]), "/usr/bin/ss -tlnp"];

export const SUDOERS = `${DEFAULT_SUDOERS}
# Ticket #2446 : supprimer une tâche planifiée de /etc/cron.d, voir les ports et leurs processus (formes exactes, sans joker).
recrue  ALL=(root) ${SUDO_FORMS.join(", ")}
`;

/** Unité et programme de la supervision (cités par systemctl status supervision). */
export const SUPERVISION_UNIT_PATH = "/etc/systemd/system/supervision.service";
export const SUPERVISION_BIN_PATH = "/usr/local/bin/supervision";
export const SUPERVISION_UNIT = `[Unit]
Description=Supervision Atelier Lumen (page d'état sur le port ${SUPERVISION_PORT})
After=network.target

[Service]
ExecStart=${SUPERVISION_BIN_PATH}
Restart=no

[Install]
WantedBy=multi-user.target
`;
export const SUPERVISION_BIN = `#!/bin/bash
# Agent de supervision d'Atelier Lumen : lancé par systemd (supervision.service),
# il publie la charge du serveur de rendu sur le port ${SUPERVISION_PORT}.
echo "supervision : ce programme est lancé par systemd (systemctl status supervision)." >&2
echo "Page d'état : curl http://localhost:${SUPERVISION_PORT}/" >&2
exit 1
`;

export const RENDER_UNIT_PATH = "/etc/systemd/system/rendu.service";
export const RENDER_UNIT = `[Unit]
Description=File d'attente des rendus 3D
After=network.target

[Service]
User=${RENDER_USER}
ExecStart=${RENDER_COMMAND}
Restart=on-failure

[Install]
WantedBy=multi-user.target
`;

export const TICKET_TXT = `TICKET #2446 - srv-rendu : plus aucun rendu ne sort
Demandé par : Marc Rivière (architecte)
Assigné à   : toi (administration)

Bonjour,

Depuis hier soir, le serveur de rendu (srv-rendu) ne fait plus rien :
mes images 3D restent dans la file d'attente. Sophie l'a redémarré ce
matin, ça n'a rien changé.

La supervision dit que le processeur est à fond. Sa page d'état :
  ${SUPERVISION_URL}
(« curl » l'affiche dans le terminal)

Avant de partir, Julien (ton prédécesseur sur ce compte) avait installé
un script pour faire les miniatures des photos de chantier. Je ne sais
pas si ça a un rapport.

Sophie t'a délégué, avec sudo, quelques commandes d'administration
précises pour ce ticket : « sudo -l » te les montre. Ton mot de passe :
${PLAYER_PASSWORD}.

Quand c'est réparé, vérifie que le service de rendu a repris : il a sa
propre page d'état, sur le port où il écoute (je ne sais plus lequel).

Quand la supervision est au vert, elle affiche un code de clôture :
réponds au ticket avec  submit CYBERLAB{...}

Merci !
Marc
`;

/** Page d'état du service de rendu. */
export const RENDER_URL = `http://localhost:${RENDER_PORT}/`;

export const TITLE = "Processus et services";

export const SUMMARY =
  "Le serveur de rendu de l'atelier tourne à vide : un script accapare le processeur, et il revient chaque fois qu'on l'arrête. Trouve-le avec ps, arrête-le avec kill, et découvre qui le relance.";

export const BRIEFING = `Tu administres srv-rendu (10.10.13.10), le serveur qui calcule les images 3D des architectes d'Atelier Lumen. Depuis hier soir, plus rien ne sort, et Marc t'a ouvert un ticket, dans ton dossier personnel.

Pas d'attaque ici : c'est ton serveur, et tu le dépannes. Le sujet, ce sont les processus. Chaque programme qui tourne est un processus, avec un numéro (PID), un propriétaire et une part du processeur. Certains sont des services, lancés et surveillés par systemd ; d'autres sont lancés à heure fixe par cron, le planificateur de tâches.

Lis le ticket, puis suis les objectifs. Tu peux demander un indice à tout moment.`;

export const OBJECTIVE_LABELS = {
  arreter: "Repérer le processus qui accapare le processeur et l'arrêter",
  trouver: "Trouver ce qui le relance",
  retirer: "Retirer la tâche planifiée qui le relance",
  definitif: "Arrêter le processus pour de bon",
  rendu: "Vérifier que le service de rendu a repris (son port, sa page d'état)",
  flag: "Clore le ticket avec le code de la supervision",
};

export const GUIDES = {
  arreter: `Commence par le ticket de Marc (« cat ticket.txt »). Il donne l'adresse de la page d'état de la supervision, un petit service qui tourne sur le serveur (« systemctl status supervision ») : « curl ${SUPERVISION_URL} » l'affiche dans le terminal (ou curl http://localhost:${SUPERVISION_PORT}/, « localhost » désignant la machine elle-même).

La supervision voit un processus qui prend presque tout le processeur. Pour le trouver : « ps aux » liste tous les processus de la machine. Les colonnes qui comptent ici : USER (son propriétaire), PID (son numéro), %CPU (sa part du processeur) et COMMAND (ce qu'il exécute). La liste est longue : « ps aux | sort -k3 -rn | head -5 » la trie par %CPU (3e colonne), du plus gourmand au moins gourmand.

Pour l'arrêter, « kill » suivi de son PID lui envoie le signal TERM, une demande polie de s'arrêter. Tu peux viser tes propres processus ; ceux des autres comptes demandent root. « pkill -f motif » fait la même chose sans chercher le numéro : il vise les processus dont la ligne de commande contient le motif.

Puis regarde de nouveau avec ps : est-il vraiment parti ?`,

  trouver: `Le processus est revenu, avec un autre PID : quelque chose le relance. « ps -ef » montre la colonne PPID, le numéro du processus parent : de qui est-il l'enfant ? « systemctl status cron » répond aussi : la ligne CGroup liste les processus lancés par le service cron.

cron lance des commandes à heures fixes. Ses tâches sont rangées dans trois endroits : la crontab de chaque utilisateur (« crontab -l » montre la tienne), le fichier /etc/crontab, et les fichiers du dossier /etc/cron.d. Une ligne de tâche se lit ainsi : minute, heure, jour du mois, mois, jour de la semaine (* = tous), puis l'utilisateur (dans /etc/crontab et /etc/cron.d seulement), puis la commande. « * * * * * » veut dire : chaque minute.

« ls /etc/cron.d » liste les fichiers ; « grep -r miniatures /etc/cron.d /etc/crontab » cherche le nom du script dans tous.`,

  retirer: `Tant que la tâche existe, cron relancera le script chaque minute : il faut d'abord la retirer. Le fichier est dans /etc/cron.d et appartient à root : ta délégation sudo (« sudo -l ») te permet de supprimer un fichier de ce dossier, sous une forme exacte. sudo compare la commande entière à ses règles : écris le chemin complet, comme « sudo -l » le montre. Ton mot de passe : ${PLAYER_PASSWORD}.

Lis bien le fichier avant : il ne contient que la tâche des miniatures. Les autres fichiers de /etc/cron.d (la sauvegarde de nuit) doivent rester.`,

  definitif: `La tâche est retirée, mais le processus qu'elle a relancé tourne toujours : retirer une tâche planifiée n'arrête pas ce qu'elle a déjà lancé. Arrête-le encore une fois (« kill PID » ou « pkill -f miniatures.sh »), puis vérifie avec « ps aux » ou « pgrep -f miniatures.sh » qu'il ne revient plus.`,

  rendu: `Un service qui travaille sur le réseau « écoute » sur un port. « ss -tln » liste les ports en écoute (t : TCP, l : en écoute, n : numéros plutôt que noms) : 22 est SSH, ${SUPERVISION_PORT} la supervision… et un troisième. L'option -p ajoute le processus qui écoute ; il faut root pour voir ceux des autres comptes, et ta délégation le permet : « sudo ss -tlnp ». « systemctl status rendu » confirme : sa commande contient le port.

Le service de rendu publie l'état de sa file d'attente sur ce port : « curl http://localhost:PORT/ ». Le processeur libéré, il doit dire qu'il calcule de nouveau.`,

  flag: `Recharge la page de la supervision : si tout est au vert, elle affiche un code de clôture de la forme CYBERLAB{...}. Sinon, elle te dit ce qui ne va pas encore. Clore le ticket : « submit » suivi du code entier.`,
};

export const HINTS = {
  arreter: [
    "« ps aux » liste les processus, avec leur part du processeur (%CPU). Lequel prend presque tout ?",
    "C'est le script des miniatures de Julien, lancé sous ton compte : « kill » suivi de son PID l'arrête, ou « pkill -f » suivi d'un morceau de sa ligne de commande.",
    "Tape exactement : pkill -f miniatures.sh",
  ] as [string, string, string],
  trouver: [
    "Un processus qui revient tout seul est relancé par quelqu'un : « ps -ef » montre son parent (PPID), « systemctl status cron » les processus lancés par cron.",
    "Les tâches de cron sont dans les crontabs des utilisateurs (crontab -l), dans /etc/crontab et dans /etc/cron.d. « ls /etc/cron.d » : un des fichiers porte le nom du script.",
    `Tape exactement : cat ${CRON_PATH}`,
  ] as [string, string, string],
  retirer: [
    `Le fichier ${CRON_PATH} appartient à root : « sudo -l » te montre les commandes que ta délégation permet.`,
    `sudo rm suivi du chemin complet du fichier, comme sudo -l l'écrit. Mot de passe : ${PLAYER_PASSWORD}.`,
    `Tape exactement : sudo rm ${CRON_PATH}`,
  ] as [string, string, string],
  definitif: [
    "Retirer la tâche n'arrête pas le processus qu'elle a déjà relancé : « pgrep -f miniatures.sh » donne son nouveau PID.",
    "Arrête-le de nouveau avec kill (son PID) ou pkill -f : cette fois, cron ne le relancera plus.",
    "Tape exactement : pkill -f miniatures.sh",
  ] as [string, string, string],
  rendu: [
    "Le ticket ne donne pas le port du service de rendu. « ss -tln » liste les ports en écoute ; « sudo ss -tlnp » dit quel processus écoute sur chacun.",
    `Le service de rendu (rendu-worker) écoute sur le port ${RENDER_PORT} : « curl http://localhost:${RENDER_PORT}/ » affiche sa page d'état.`,
    `Tape exactement : curl http://localhost:${RENDER_PORT}/`,
  ] as [string, string, string],
  flag: [
    "Le code de clôture n'apparaît sur la page de la supervision que lorsque tout est au vert.",
    `Recharge la page avec curl ${SUPERVISION_URL} : si une alerte reste, elle dit ce qu'il manque. Sinon, recopie le code avec « submit ».`,
    `Tape exactement : submit ${FLAG}`,
  ] as [string, string, string],
};

export const PATH_LABELS = {
  tuer: "Processus arrêté d'abord, relancé par cron, puis tâche retirée",
  cron: "Tâche planifiée retirée avant que cron ne relance le processus",
};

export const PATH_CATEGORIES = {
  tuer: "Arrêter d'abord, comprendre ensuite",
  cron: "Couper la source d'abord",
};

export const DEBRIEF = `Bien joué : le processeur est libre, les rendus de Marc repartent, et la sauvegarde de cette nuit partira comme prévu.

CE QUE TU AS APPRIS
- Les processus : ps aux les liste avec leur propriétaire (USER), leur numéro (PID), leur part du processeur (%CPU) et leur commande ; ps -ef montre leur parent (PPID). pgrep -f trouve un numéro à partir de la ligne de commande.
- Les arrêter : kill PID envoie TERM, une demande d'arrêt ; kill -9 PID envoie KILL, un arrêt forcé, à garder pour un processus qui ne répond pas. pkill -f motif vise par la ligne de commande. On ne vise que ses propres processus ; root les vise tous.
- Les services : systemctl status montre l'état d'un service, son processus principal et ceux de son groupe (CGroup). Les tâches lancées par cron apparaissent dans le groupe du service cron. ss -tln liste les ports en écoute ; avec -p (et root pour les processus des autres), le processus qui écoute sur chacun.
- cron : une ligne « minute heure jour mois jour-de-semaine [utilisateur] commande », dans la crontab d'un utilisateur (crontab -l), dans /etc/crontab ou dans /etc/cron.d. Un processus qui revient chaque minute après avoir été tué : cherche sa tâche.
- L'ordre compte : retirer la tâche d'abord, puis arrêter le processus. Dans l'autre sens, il revient.

SUR UN VRAI SYSTÈME
Un processus qui « revient tout seul » est un classique, de bonne foi (un script de relance comme celui de Julien) ou non : un logiciel malveillant qui mine de la cryptomonnaie se cache souvent derrière une tâche cron qui le relance, parfois dans la crontab d'un service (« sudo crontab -u www-data -l »). On le repère de la même façon : ps pour la consommation, le parent pour l'origine, les crontabs et les services pour la relance. Ensuite, on corrige la cause : ici, la boucle « while true » sans sortie du script de Julien.

Pour un vrai service, on ne tue pas son processus : « sudo systemctl stop service » l'arrête proprement (systemd relancerait sinon un service réglé avec Restart=on-failure), et « sudo systemctl disable service » l'empêche de redémarrer avec la machine. Et top (ou htop) affiche les processus les plus gourmands en direct.

COMMANDES À RETENIR
  ps aux | sort -k3 -rn | head        les processus les plus gourmands
  ps -ef                              les processus et leur parent (PPID)
  pgrep -f motif                      le PID d'après la ligne de commande
  kill PID / kill -9 PID              arrêter / arrêter de force
  systemctl status cron               un service et ses processus
  sudo ss -tlnp                       les ports en écoute et leur processus
  crontab -l ; ls /etc/cron.d         les tâches planifiées
  cat /etc/crontab                    les tâches du système

LA SUITE
Deux façons d'y arriver : arrêter le processus d'abord, le voir revenir et remonter jusqu'à cron, ou couper la source avant que cron ne le relance. Si tu n'en as suivi qu'une, rejoue la mission pour essayer l'autre (bonus d'XP).`;
