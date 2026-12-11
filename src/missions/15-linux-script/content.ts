/** Mission « Automatiser » (parcours Bases Linux, 6) : un script bash qui vérifie 20 machines, sans attaque. */

export const HOST_IP = "192.168.10.5";
export const HOSTNAME = "poste-admin";
export const HOME = "/home/recrue";

/** Machines du réseau de l'atelier, dans l'ordre de la liste de Sophie (nom, adresse). */
export const MACHINES: [string, string][] = [
  ["box-internet", "192.168.10.1"],
  ["poste-sophie", "192.168.10.21"],
  ["poste-lea", "192.168.10.22"],
  ["poste-marc", "192.168.10.23"],
  ["poste-julie", "192.168.10.24"],
  ["poste-hugo", "192.168.10.25"],
  ["poste-accueil", "192.168.10.26"],
  ["poste-reunion", "192.168.10.27"],
  ["nas-sauvegarde", "192.168.10.30"],
  ["srv-fichiers", "192.168.10.31"],
  ["srv-impression", "192.168.10.32"],
  ["imprimante-1er", "192.168.10.40"],
  ["imprimante-rdc", "192.168.10.41"],
  ["traceur-a0", "192.168.10.42"],
  ["borne-wifi-1er", "192.168.10.50"],
  ["borne-wifi-rdc", "192.168.10.51"],
  ["camera-entree", "192.168.10.60"],
  ["camera-parking", "192.168.10.61"],
  ["badgeuse", "192.168.10.70"],
  ["telephone-accueil", "192.168.10.71"],
];
/** La seule machine qui ne répond pas au ping (la réponse). */
export const DOWN = "borne-wifi-rdc";
export const FLAG = DOWN;

export const LIST_PATH = `${HOME}/machines.txt`;
export const SCRIPTS_DIR = `${HOME}/scripts`;
/** Le script demandé par Sophie. */
export const SCRIPT_PATH = `${SCRIPTS_DIR}/verif.sh`;
export const REPORT_PATH = `${HOME}/rapport.txt`;
export const TICKET_PATH = `${HOME}/ticket.txt`;

/** Script de référence, tel qu'on l'écrit dans l'onglet Code (guide). */
export const REFERENCE_SCRIPT = `#!/bin/bash
# Teste chaque machine d'une liste avec ping ; écrit les injoignables dans ~/rapport.txt
liste=$1
for machine in $(cat $liste); do
  ping -c 1 $machine > /dev/null || echo $machine
done > ~/rapport.txt
echo "Vérification terminée : $(wc -l < ~/rapport.txt) machine(s) injoignable(s)"
`;

/** Le même script en une ligne, que l'on peut taper au terminal (indice 3). */
export const ONE_LINE_SCRIPT = "for m in $(cat $1); do ping -c 1 $m > /dev/null || echo $m; done > ~/rapport.txt";

export const TICKET_TXT = `TICKET #2460 - Une machine ne répond plus sur le réseau
Demandé par : Sophie Marchand (gérante)
Assigné à   : toi (administration)

Bonjour,

Ce matin, la box a envoyé une alerte : « 1 appareil du réseau ne
répond plus ». Elle ne dit pas lequel !

La liste de nos 20 machines est dans ~/machines.txt (un nom par ligne).
Je voudrais un script, que je pourrai relancer moi-même chaque matin :
  - il prend la liste des machines en argument :
      ./verif.sh ~/machines.txt
  - il teste chaque machine avec ping ;
  - il écrit dans ~/rapport.txt le nom de chaque machine injoignable,
    une par ligne (rien d'autre : les machines qui répondent n'y
    figurent pas).

Écris-le dans l'onglet Code : il arrive dans ~/scripts/ sur ta machine.

Quand le rapport est prêt, réponds au ticket avec le nom de la machine
injoignable :  submit <nom>

Merci !
Sophie
`;

/** Réponse de `submit` avant le travail (Ruling P7-R31) : la même pour un bon et un mauvais nom. */
export const SUBMIT_GATE =
  "(CyberLab) Sophie attend d'abord ~/rapport.txt, écrit après avoir testé les 20 machines de la liste avec ping : lance le script (ou ta boucle), puis réponds.";

export const TITLE = "Automatiser";

export const SUMMARY =
  "Une machine sur vingt ne répond plus, et Sophie veut un outil qu'elle pourra relancer : écris ton premier script bash (variables, $(…), boucle for), rends-le exécutable et laisse-le pinger le réseau à ta place.";

export const BRIEFING = `Tu es l'administrateur d'Atelier Lumen, sur ton poste d'administration (poste-admin, 192.168.10.5), au milieu du réseau du bureau. Sophie t'a ouvert un ticket, dans ton dossier personnel : une machine sur vingt ne répond plus, et personne ne sait laquelle.

Pas d'attaque ici : tu automatises. Tester vingt machines à la main, c'est vingt commandes ; le refaire chaque matin, c'est une corvée. Un script bash est un fichier qui contient des commandes, exécutées dans l'ordre, avec des variables et des boucles. Tu l'écriras dans l'onglet Code : chaque enregistrement arrive dans ~/scripts/ sur ta machine, où le terminal le voit.

Lis le ticket, puis suis les objectifs. Tu peux demander un indice à tout moment.`;

export const OBJECTIVE_LABELS = {
  liste: "Lire la liste des machines",
  ping: "Tester une machine à la main avec ping",
  script: "Écrire le script ~/scripts/verif.sh (onglet Code)",
  executable: "Rendre verif.sh exécutable",
  rapport: "Lancer le script : il écrit le rapport des machines injoignables",
  flag: "Répondre au ticket avec la machine injoignable",
};

export const GUIDES = {
  liste: `Commence par le ticket de Sophie (« cat ticket.txt »), puis la liste des machines : « cat machines.txt ». « wc -l machines.txt » compte ses lignes : une machine par ligne.`,

  ping: `« ping » envoie un petit message à une machine et attend sa réponse. « ping -c 1 nom » n'en envoie qu'un : une ligne « 64 bytes from … » veut dire que la machine a répondu ; « 100% packet loss », qu'elle ne répond pas.

Chaque commande rend aussi un code de retour, invisible, que bash garde dans la variable $? : 0 si tout s'est bien passé, autre chose sinon. Essaie « ping -c 1 poste-sophie », puis « echo $? ». C'est ce code qu'un script utilisera pour décider.`,

  script: `Un script, c'est une suite de commandes dans un fichier. Dans l'onglet Code, crée un fichier verif.sh et écris :

${REFERENCE_SCRIPT}
Ligne par ligne :
- #!/bin/bash (le « shebang ») dit au système quel programme lit le fichier ;
- liste=$1 range dans la variable liste le premier argument donné au script (./verif.sh ~/machines.txt) ; $liste la relit ;
- $(cat $liste) est remplacé par le contenu du fichier : la liste des noms ;
- for machine in … ; do … done répète les commandes entre do et done pour chaque nom, rangé à tour de rôle dans $machine ;
- « ping … > /dev/null » jette l'affichage de ping ; « || echo $machine » n'écrit le nom que si ping a échoué (code de retour différent de 0) ;
- « done > ~/rapport.txt » envoie dans le rapport tout ce que la boucle écrit.

Attention : if, while et case ne sont pas simulés dans CyberLab. Pour décider, utilise les codes de retour avec || (« sinon ») et && (« si ça a marché »), comme ci-dessus.

Chaque enregistrement arrive dans ~/scripts/verif.sh sur ta machine : « cat ~/scripts/verif.sh » le montre dans le terminal.`,

  executable: `Pour lancer un script comme un programme (./verif.sh), il faut le droit d'exécution, x. Un fichier créé par l'onglet Code n'a que rw-r--r-- : « ls -l ~/scripts » le montre. « chmod +x fichier » ajoute x pour tout le monde (rwxr-xr-x) ; « chmod u+x » pour toi seulement.`,

  rapport: `Lance ton script avec la liste en argument : « ~/scripts/verif.sh ~/machines.txt », ou depuis ~/scripts : « ./verif.sh ~/machines.txt » (« ./ » : le fichier du dossier courant ; sans lui, bash chercherait une commande verif.sh dans le PATH). Puis « cat ~/rapport.txt ».

Si le rapport n'est pas juste, modifie le script dans l'onglet Code et relance-le : chaque enregistrement remplace le fichier sur ta machine. « bash -x » n'est pas simulé : ajoute des « echo » pour voir ce qui se passe.`,

  flag: `Le rapport (~/rapport.txt) donne le nom de la machine injoignable. Réponds au ticket avec « submit » suivi de ce nom, tel qu'il est écrit.`,
};

export const HINTS = {
  liste: [
    "Le ticket dit où est la liste des machines. Quelle commande affiche un fichier ?",
    "« cat machines.txt » affiche la liste, dans ton dossier personnel.",
    "Tape exactement : cat machines.txt",
  ] as [string, string, string],
  ping: [
    "ping envoie un message à une machine et attend sa réponse ; -c 1 n'en envoie qu'un.",
    "Prends un nom de la liste : « ping -c 1 nom ». « 64 bytes from » : elle répond ; « 100% packet loss » : elle ne répond pas.",
    `Tape exactement : ping -c 1 ${MACHINES[1][0]}`,
  ] as [string, string, string],
  script: [
    "Dans l'onglet Code, crée un fichier verif.sh : il arrive dans ~/scripts/verif.sh. Une boucle for parcourt la liste donnée en argument ($1), ping teste chaque nom, et || echo n'écrit que ceux qui ne répondent pas.",
    `Le script tient même en une ligne : ${ONE_LINE_SCRIPT}. Écris-le dans l'onglet Code (ou, au terminal, avec echo '…' > ~/scripts/verif.sh).`,
    `Tape exactement : echo '${ONE_LINE_SCRIPT}' > ~/scripts/verif.sh`,
  ] as [string, string, string],
  executable: [
    "« ls -l ~/scripts » : il manque le x (exécution) aux droits de ton script.",
    "« chmod +x fichier » ajoute le droit d'exécution.",
    "Tape exactement : chmod +x ~/scripts/verif.sh",
  ] as [string, string, string],
  rapport: [
    "Lance le script avec le chemin de la liste en argument ; il remplace $1 par ce chemin.",
    "« ~/scripts/verif.sh ~/machines.txt » le lance ; « cat ~/rapport.txt » montre le résultat.",
    "Tape exactement : ~/scripts/verif.sh ~/machines.txt",
  ] as [string, string, string],
  flag: [
    "La réponse est le nom écrit dans ~/rapport.txt par ton script.",
    "« cat ~/rapport.txt » l'affiche. Réponds avec « submit » suivi du nom seul.",
    `Tape exactement : submit ${FLAG}`,
  ] as [string, string, string],
};

export const PATH_LABELS = {
  script: "Rapport écrit par un script exécuté",
  invite: "Rapport écrit depuis l'invite (boucle tapée au terminal)",
};

export const PATH_CATEGORIES = {
  script: "Script réutilisable",
  invite: "Boucle à l'invite",
};

export const DEBRIEF = `Bien joué : la borne Wi-Fi du rez-de-chaussée ne répond plus (sans doute débranchée), et Sophie a un outil qu'elle peut relancer chaque matin.

CE QUE TU AS APPRIS
- Un script bash : un fichier de commandes, avec #!/bin/bash en première ligne. « bash script.sh » le lance ; « chmod +x » puis « ./script.sh » aussi, comme un programme.
- Les arguments : $1, $2… sont les mots donnés après le nom du script ; une variable se range (liste=$1, sans espace autour du =) et se relit ($liste).
- $(commande) est remplacé par ce que la commande affiche : $(cat fichier), $(wc -l < fichier).
- La boucle : for x in liste; do …; done répète les commandes pour chaque élément ; une redirection après done enregistre tout ce que la boucle écrit.
- Les codes de retour : 0 = succès. « a || b » lance b seulement si a échoue, « a && b » seulement si a réussit ; $? garde le dernier code.

SUR UN VRAI SYSTÈME
Ce petit script est le début de toute supervision : on le lance chaque matin avec cron (« 0 8 * * * /home/recrue/scripts/verif.sh /home/recrue/machines.txt »), et on ajoute un envoi de courriel quand le rapport n'est pas vide. Les outils de supervision (Zabbix, Nagios, Uptime Kuma…) font la même chose, en continu. Deux précautions : une machine qui ne répond pas au ping n'est pas forcément éteinte (un pare-feu peut bloquer ces messages), et « ping -W 1 » évite d'attendre longtemps chaque machine muette.

Une boucle tapée à l'invite fait le même travail une fois ; un script se relit, se corrige, se partage et se relance demain. Dès qu'une suite de commandes sert deux fois, elle mérite un fichier.

COMMANDES À RETENIR
  ping -c 1 machine                   une machine répond-elle ?
  echo $?                             le code de retour de la dernière commande
  chmod +x script.sh                  rendre un script exécutable
  ./script.sh argument                le lancer ($1 vaut argument)
  for m in $(cat liste); do …; done   répéter pour chaque ligne d'un fichier
  commande || echo "échec"            agir seulement en cas d'échec

LA SUITE
Deux façons d'obtenir le rapport : par un script exécuté, que Sophie pourra relancer, ou par une boucle tapée directement au terminal. Si tu n'en as suivi qu'une, rejoue la mission pour essayer l'autre (bonus d'XP). Les objectifs, eux, demandent le script : c'est l'outil que Sophie attend. Tout ce que tu as vu dans le parcours Bases Linux sert aussi dans les missions d'attaque.`;
