import { DEFAULT_SUDOERS } from "../../engine/world/users";

/** Mission « Droits et comptes » (parcours Bases Linux, 3) : refermer des droits trop ouverts, sans attaque. */

export const HOST_IP = "10.10.12.10";
export const HOSTNAME = "srv-partage";
export const HOME = "/home/recrue";
export const PLAYER_PASSWORD = "recrue";
export const FLAG = "CYBERLAB{droits_bien_refermes}";

export const SUPERVISION_PORT = 8080;
export const SUPERVISION_URL = `http://${HOSTNAME}:${SUPERVISION_PORT}/`;

/** Compte du service de facturation, seul à devoir lire ses secrets. */
export const SERVICE_USER = "appli";
export const APP_DIR = "/srv/appli";
export const SECRETS_PATH = `${APP_DIR}/config/secrets.env`;
export const APP_CONF_PATH = `${APP_DIR}/config/appli.conf`;
/** Script de sauvegarde lancé chaque nuit par root (cron). */
export const SCRIPT_DIR = "/opt/sauvegarde";
export const SCRIPT_PATH = `${SCRIPT_DIR}/sauvegarde.sh`;
export const TICKET_PATH = `${HOME}/ticket.txt`;

export const SECRETS_ENV = `# Facturation Lumen - secrets de production
# NE PAS PARTAGER
DB_HOST=127.0.0.1
DB_USER=facturation
DB_PASSWORD=Ardoise-Velours-4821
API_BANQUE_CLE=sk_fictive_0a7f3c9e51b2d864
`;

export const APP_CONF = `# Facturation Lumen - réglages (sans secret)
port=9300
devise=EUR
secrets=/srv/appli/config/secrets.env
`;

export const BACKUP_SCRIPT = `#!/bin/bash
# Sauvegarde de nuit du serveur de fichiers (lancée par root, voir /etc/crontab)
DEST=/var/backups/partage-$(date +%F).tar.gz
tar -czf "$DEST" /srv/partage /srv/appli
echo "Sauvegarde terminée : $DEST"
`;

export const CRONTAB = `# /etc/crontab: system-wide crontab
SHELL=/bin/sh
PATH=/usr/local/sbin:/usr/local/bin:/sbin:/bin:/usr/sbin:/usr/bin

# m h dom mon dow user  command
17 *    * * *   root    cd / && run-parts --report /etc/cron.hourly
30 2    * * *   root    /opt/sauvegarde/sauvegarde.sh
`;

/** Ligne de secret que la supervision cherche aussi dans les copies. */
export const DB_PASSWORD_LINE = "DB_PASSWORD=Ardoise-Velours-4821";

/**
 * Formes de chmod, chown et chgrp permises sur chaque fichier (Ruling P7-R27 : aucun joker). Pas de forme
 * avec une virgule ni un « = » (u=rw,go=) : ils ont un sens dans la syntaxe de sudoers.
 */
const SECRET_CHMOD = ["600", "0600", "640", "0640", "400", "440", "o-r", "o-rwx", "go-rwx"];
const SECRET_CHOWN = ["appli", "appli:appli", "root:appli", "root"];
const SCRIPT_CHMOD = ["755", "0755", "go-w"];
const SCRIPT_CHOWN = ["root", "root:root"];

const rule = (cmd: string, forms: string[], path: string) => forms.map((f) => `/usr/bin/${cmd} ${f} ${path}`).join(", ");

/**
 * Délégation de l'administrateur junior : des commandes exactes sur les deux fichiers signalés, et rien
 * d'autre (un joker comme « chmod * fichier » accepterait aussi d'autres fichiers sur la même ligne).
 */
export const SUDOERS = `${DEFAULT_SUDOERS}
# Administration déléguée (ticket ADM-114) : droits des deux fichiers signalés seulement, sans joker.
recrue  ALL=(root) ${rule("chown", SECRET_CHOWN, SECRETS_PATH)}, /usr/bin/chgrp appli ${SECRETS_PATH}
recrue  ALL=(root) ${rule("chmod", SECRET_CHMOD, SECRETS_PATH)}
recrue  ALL=(root) ${rule("chmod", SCRIPT_CHMOD, SCRIPT_PATH)}, ${rule("chown", SCRIPT_CHOWN, SCRIPT_PATH)}
# Vérifier que le service lit toujours ses secrets, avec son identité.
recrue  ALL=(appli) /usr/bin/cat ${SECRETS_PATH}
`;

/** Unité systemd et programme du service de supervision (cités par systemctl status supervision). */
export const SUPERVISION_UNIT_PATH = "/etc/systemd/system/supervision.service";
export const SUPERVISION_BIN_PATH = "/usr/local/bin/supervision";
export const SUPERVISION_UNIT = `[Unit]
After=network.target

[Service]
ExecStart=${SUPERVISION_BIN_PATH}
Restart=no

[Install]
WantedBy=multi-user.target
`;
export const SUPERVISION_BIN = `#!/bin/bash
# Agent de supervision d'Atelier Lumen : lancé par systemd (supervision.service),
# il publie l'état des fichiers sensibles sur le port ${SUPERVISION_PORT}.
echo "supervision : ce programme est lancé par systemd (systemctl status supervision)." >&2
echo "Page d'état : curl http://localhost:${SUPERVISION_PORT}/" >&2
exit 1
`;

export const TICKET_TXT = `TICKET #2431 - srv-partage : 2 alertes de la supervision
Demandé par : Sophie Marchand (gérante)
Assigné à   : toi (administration)

Bonjour,

La supervision du serveur de fichiers (srv-partage) est passée au rouge
cette nuit, juste après l'installation du nouveau logiciel de
facturation par Léa. Je n'y comprends rien, mais elle parle de droits.

Sa page d'état :  ${SUPERVISION_URL}
(« curl » l'affiche dans le terminal)

Je t'ai donné, avec sudo, le droit de changer les droits et le
propriétaire des deux fichiers signalés (chmod, chown, chgrp), sous des
formes précises, et rien d'autre. sudo compare la commande entière à ses
règles : écris-la comme « sudo -l » la montre, avec le chemin complet. Ton mot de passe est celui de ton compte :
${PLAYER_PASSWORD}. « sudo -l » te rappelle ce que tu peux faire.

Quand tout est au vert, la supervision affiche un code de clôture :
réponds au ticket avec  submit CYBERLAB{...}

Attention : la facturation doit continuer de marcher, et la sauvegarde
de cette nuit aussi.

Merci !
Sophie
`;

export const TITLE = "Droits et comptes";

export const SUMMARY =
  "Le serveur de fichiers de l'atelier est passé au rouge : un fichier de secrets lisible par tous, un script de root modifiable par tous. Referme les droits avec chmod, chown et sudo, sans rien casser.";

export const BRIEFING = `Tu administres le serveur de fichiers d'Atelier Lumen, srv-partage (10.10.12.10). Hier soir, Léa a installé le nouveau logiciel de facturation ; depuis, la supervision du serveur est au rouge. Sophie t'a ouvert un ticket, dans ton dossier personnel.

Pas d'attaque ici : c'est ton serveur, et tu le répares. Le sujet, ce sont les droits. Sur Linux, chaque fichier a un propriétaire, un groupe, et des droits de lecture (r), d'écriture (w) et d'exécution (x) pour chacun des trois, plus « tous les autres ». Un droit de trop, et n'importe quel compte lit un mot de passe ou modifie un programme lancé par root.

Tu n'es pas root : pour certaines commandes, tu passes par sudo, qui te les accorde une à une. Lis le ticket, puis suis les objectifs. Tu peux demander un indice à tout moment.`;

export const OBJECTIVE_LABELS = {
  supervision: "Consulter la page d'état de la supervision",
  confier: "Confier le fichier de secrets au service appli",
  secrets: "Retirer aux autres comptes la lecture du fichier de secrets",
  script: "Interdire aux autres comptes de modifier le script de sauvegarde",
  verifier: "Vérifier que le service appli lit toujours ses secrets",
  flag: "Clore le ticket avec le code de la supervision",
};

export const GUIDES = {
  supervision: `Commence par le ticket de Sophie (« cat ticket.txt »). Il donne l'adresse de la page d'état de la supervision : un petit service qui tourne sur le serveur (« systemctl status supervision ») et vérifie les fichiers sensibles.

« curl » affiche une page web dans le terminal : curl ${SUPERVISION_URL} (ou curl http://localhost:${SUPERVISION_PORT}/, « localhost » désignant la machine elle-même). La page te dira quels fichiers posent problème, et pourquoi.`,

  confier: `Regarde le fichier de secrets en détail : « ls -l /srv/appli/config ». La première colonne, par exemple -rw-r--r--, se lit en trois groupes de trois lettres : le propriétaire (rw-), le groupe (r--), et tous les autres (r--). Viennent ensuite le nom du propriétaire et celui du groupe.

Ici, le fichier appartient à lea, et « tous les autres » peuvent le lire : n'importe quel compte du serveur lit le mot de passe de la base de données. Le service appli ne le lit que grâce à ce droit des autres : avant de le retirer, il faut confier le fichier au service. Deux façons :
- le donner au compte appli : sudo chown appli ${SECRETS_PATH} ;
- le confier au groupe appli, avec root comme propriétaire : sudo chown root:appli ${SECRETS_PATH}.

Ces commandes demandent sudo : le fichier n'est pas à toi. sudo compare la commande entière à ses règles (« sudo -l ») : écris le chemin complet du fichier. Ton mot de passe : ${PLAYER_PASSWORD}.`,

  secrets: `Il reste à retirer la lecture à tous les autres comptes. En chiffres, chaque groupe de trois lettres devient un chiffre : r vaut 4, w vaut 2, x vaut 1, et on additionne (rw- = 6, r-- = 4, --- = 0).
- Fichier donné à appli : sudo chmod 600 (« rw------- », réservé au propriétaire).
- Fichier confié au groupe appli : sudo chmod 640 (« rw-r----- », lisible par le groupe).

Tu peux aussi écrire les droits en lettres : chmod o-r retire (-) la lecture (r) aux autres (o). Attention : fermer le dossier au lieu du fichier ne suffit pas, la supervision regarde le fichier lui-même.`,

  script: `Le script /opt/sauvegarde/sauvegarde.sh est lancé chaque nuit par root (regarde /etc/crontab). Ses droits, -rwxrwxrwx, permettent à n'importe quel compte de le modifier : il suffirait d'y ajouter une ligne pour qu'elle s'exécute en root la nuit suivante. C'est un chemin classique pour devenir root sur un serveur mal réglé.

Retire le droit d'écriture au groupe et aux autres : sudo chmod 755 (rwxr-xr-x), ou en lettres sudo chmod go-w. Garde-le exécutable : sinon la sauvegarde de cette nuit échouera.`,

  verifier: `Avant de fermer un ticket, un administrateur vérifie qu'il n'a rien cassé. Le service de facturation tourne sous le compte appli : peut-il encore lire ses secrets ?

« sudo -u appli commande » lance une commande avec l'identité d'appli (et non celle de root). La délégation t'y autorise pour cat du fichier de secrets, avec son chemin complet. Si cat affiche le fichier, le service peut le lire ; s'il répond « Permission denied », il faut revoir le propriétaire ou le groupe. Et toi, sans sudo, tu ne dois plus pouvoir le lire.`,

  flag: `Recharge la page de la supervision : si toutes les vérifications sont au vert, elle affiche un code de clôture de la forme CYBERLAB{...}. Sinon, elle te dit ce qui ne va pas encore. Clore le ticket : « submit » suivi du code entier.`,
};

export const HINTS = {
  supervision: [
    "Le ticket de Sophie, dans ton dossier personnel, donne l'adresse de la page d'état. Quelle commande affiche une page web dans le terminal ?",
    `« curl » suivi d'une adresse affiche la page. L'adresse est ${SUPERVISION_URL}`,
    `Tape exactement : curl ${SUPERVISION_URL}`,
  ] as [string, string, string],
  confier: [
    "« ls -l /srv/appli/config » : le fichier de secrets appartient à lea, et le service appli ne le lit que parce que tout le monde peut le lire. Il faut d'abord le confier au service.",
    `chown change le propriétaire (chown appli fichier) ou le propriétaire et le groupe (chown root:appli fichier). Le fichier n'est pas à toi : passe par sudo, avec le chemin complet (mot de passe : ${PLAYER_PASSWORD}).`,
    `Tape exactement : sudo chown appli ${SECRETS_PATH}`,
  ] as [string, string, string],
  secrets: [
    "Le dernier groupe de trois lettres de « ls -l » concerne tous les autres comptes : il ne doit plus contenir de r.",
    "chmod 600 réserve le fichier à son propriétaire (appli) ; chmod 640 le laisse lisible par son groupe (si tu l'as confié au groupe appli). Passe par sudo, avec le chemin complet.",
    `Tape exactement : sudo chmod 600 ${SECRETS_PATH}`,
  ] as [string, string, string],
  script: [
    "« ls -l /opt/sauvegarde » : -rwxrwxrwx veut dire que tout le monde peut modifier ce script, que root lance chaque nuit.",
    "Retire l'écriture (w) au groupe (g) et aux autres (o), en gardant l'exécution : chmod go-w, ou chmod 755. Le script est à root : passe par sudo.",
    `Tape exactement : sudo chmod 755 ${SCRIPT_PATH}`,
  ] as [string, string, string],
  verifier: [
    "Le service tourne sous le compte appli. sudo sait lancer une commande avec l'identité d'un autre compte que root.",
    `« sudo -u appli cat ${SECRETS_PATH} » affiche le fichier tel que le voit appli. « sudo -l » te montre que cette commande t'est permise.`,
    `Tape exactement : sudo -u appli cat ${SECRETS_PATH}`,
  ] as [string, string, string],
  flag: [
    "Le code de clôture n'apparaît sur la page de la supervision que lorsque tout est au vert.",
    `Recharge la page avec curl ${SUPERVISION_URL} : si une alerte reste, elle dit ce qu'il manque. Sinon, recopie le code avec « submit ».`,
    `Tape exactement : submit ${FLAG}`,
  ] as [string, string, string],
};

export const PATH_LABELS = {
  proprietaire: "Secrets confiés au compte du service (propriétaire appli)",
  groupe: "Secrets confiés au groupe du service (groupe appli)",
};

export const PATH_CATEGORIES = {
  proprietaire: "Droits du propriétaire",
  groupe: "Droits du groupe",
};

export const DEBRIEF = `Bien joué : la supervision est au vert, la facturation marche, et la sauvegarde de cette nuit aussi.

CE QUE TU AS APPRIS
- Lire des droits : -rw-r----- se lit propriétaire (rw-), groupe (r--), autres (---). Linux applique UN seul de ces groupes : celui du propriétaire si c'est toi, sinon celui du groupe si tu en fais partie, sinon celui des autres.
- Les changer : chmod en chiffres (600, 640, 755 : r = 4, w = 2, x = 1) ou en lettres (o-r, go-w, u+x) ; chown change le propriétaire (et le groupe avec chown root:appli), chgrp le groupe seul.
- sudo n'est pas « tout ou rien » : /etc/sudoers accorde des commandes précises, à des comptes précis. sudo -l liste les tiennes ; sudo -u appli agit avec l'identité d'appli, pas celle de root.
- Vérifier après coup : un droit refermé trop fort casse un service. Tester avec l'identité du service (sudo -u) évite la panne de minuit.

SUR UN VRAI SYSTÈME
Ces deux erreurs sont parmi les plus fréquentes. Un fichier de configuration lisible par tous (mots de passe, clés d'API) est la première chose qu'un intrus cherche après être entré avec un compte sans privilèges. Un script lancé par root mais modifiable par d'autres (cron, sauvegardes, démarrage) est un chemin classique vers root. Pour les retrouver sur un serveur : « find / -perm -o+w -type f » (modifiables par tous) et « find /srv /etc -perm -o+r -name "*.env" ».

Une remarque sur ta délégation sudo : elle énumère des commandes exactes. Avec un joker (« /usr/bin/chmod * /srv/appli/config/secrets.env »), l'étoile accepterait aussi d'autres fichiers sur la même ligne : « sudo chmod 777 /etc/sudoers.d /srv/appli/config/secrets.env » ouvrirait le dossier des règles de sudo, il suffirait d'y déposer « recrue ALL=(ALL) NOPASSWD: ALL » pour devenir root. Un joker dans sudoers, sur chmod ou chown, donne presque toujours root. En vrai, on énumère les commandes permises, ou on confie ces changements à un outil de gestion de configuration. Moins de droits, moins de risques : c'est le principe du moindre privilège.

COMMANDES À RETENIR
  ls -l fichier                       lire les droits, le propriétaire et le groupe
  sudo chmod 600 fichier              réservé au propriétaire
  sudo chmod 640 fichier              propriétaire + lecture du groupe
  sudo chmod go-w fichier             plus d'écriture pour le groupe et les autres
  sudo chown appli:appli fichier      changer de propriétaire et de groupe
  sudo -l                             ce que sudo t'autorise
  sudo -u appli cat fichier           tester avec l'identité d'un service
  curl http://localhost:8080/         une page servie par la machine elle-même

LA SUITE
Deux façons de rendre ses secrets au service : par le propriétaire (appli, 600) ou par le groupe (root:appli, 640). Si tu n'en as suivi qu'une, rejoue la mission pour essayer l'autre (bonus d'XP).`;
