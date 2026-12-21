/** Processus : ps, kill, relances de cron, services, shells fermés par un signal. */
import { interrupt, reload, saveFile, trial, type Scenario } from "../scenario";
import { passwordOf, TO_ADMIN, TO_ROOT } from "../trial/passwords";

const ADMIN = passwordOf("admin");
const RECRUE = passwordOf("recrue");
const STAGIAIRE = passwordOf("stagiaire");

const PS: Scenario[] = [
  trial("ps-aux", "tous les processus : noyau, systemd, services, processus de la mission, ps lui-même", ["ps aux", "ps aux"]),
  trial("ps-ef", "colonnes de -ef : parent, heure ou date de départ, temps cumulé", ["ps -ef"]),
  trial("ps-court", "ps seul, -e, -f, x, a, u", ["ps", "ps -f", "ps u", "ps x", "ps a", "ps -A"]),
  trial("ps-choix", "-u, -p, -C, listes", [
    "ps -u appli", "ps -u admin,appli", "ps -p 1", "ps -p 1,512 -f", "ps -p '1 2 3'", "ps -C apache2", "ps -C cron,nginx", "ps -fp 812", "ps -fu recrue",
    "ps -p1310 -u", "ps -p 99999; echo $?", "ps -C absent; echo $?", "ps -u superviseur u",
  ]),
  trial("ps-erreurs", "options et listes refusées", ["ps -u personne", "ps -p abc", "ps -p", "ps -C", "ps -o pid", "ps --sort=pid", "ps z", "ps -ef -x", "ps aux1", "ps -p ,"]),
  trial("ps-dans-un-tube", "les autres maillons du tube tournent aussi", [
    "ps | cat", "ps -f | cat -n | cat", "echo $USER | ps x | cat \"$HOME\" -", "ps | for i in 1; do cat; done", "X=a; ps -f | cat $X '$X' $(echo non)",
    "echo $(ps)", "ps; ps", "ps > f; cat f",
  ]),
  trial("ps-numeros", "chaque ps réserve des numéros ; $$ du shell", [
    "echo $$; ps -p $$", "ps", "ps | cat | cat", "ps", ...TO_ADMIN, "echo $$; ps", "exit", "ps", ...TO_ADMIN, "echo $$",
  ]),
  trial("ps-apres-su", "processus de su, de sudo et de leurs shells, vus par chacun", [
    "su - admin", ADMIN, "ps -f", "ps x", "sudo -u appli -s", "ps -f", "ps aux", "exit", "exit", "ps -ef",
  ]),
  trial("ps-dates", "départ dans la journée, un autre jour, une autre année", ["ps u -p 1355", "ps -fp 1360", "ps -fp 1310", "ps -fp 1340"], "2027-01-01T00:05:00.000Z"),
  trial("ps-heure", "le temps cumulé avance avec l'horloge", ["ps u -p 1310", ...Array.from({ length: 8 }, () => ":"), "ps u -p 1310", "sudo id", "ps -fp 1310"]),
  trial("limite-texte-de-commande-dans-ps", "4 096 caractères montrés pour une autre commande du tube", [
    "X=$(printf 'x%.0s' {1..1000}); Y=$X$X$X$X; ps -f | cat", "true $Y$X | ps -f", "true a \"$Y\" 'bcd' $X | ps -f",
  ]),
];

const KILL: Scenario[] = [
  trial("kill-simple", "TERM par défaut, processus disparu, absent, d'un autre", [
    "kill 1355; ps x", "kill 1355", "kill 812", "kill 1", "kill 99999", "kill 1355 1356 812; echo $?", "kill -9 1356; ps x",
  ]),
  trial("kill-formes", "signal par numéro ou par nom, options", [
    "kill -0 1355; echo $?", "kill -s 0 812; echo $?", "kill -HUP 1355", "kill -s TERM 1355; kill -n 9 1356", "kill -SIGKILL 1356", "kill -kill 1322",
    "kill -9 -- 1310", "kill -RTMIN+1 1310", "ps x",
  ]),
  trial("kill-liste", "kill -l, avec des numéros, des noms, des codes de sortie", [
    "kill -l", "kill -l 9 15 137", "kill -l KILL term SIGHUP RTMAX", "kill -L", "kill -l 0", "kill -l 32", "kill -l 9 abc 15", "kill -l RTMIN+3 RTMAX-2 50",
  ]),
  trial("kill-erreurs", "arguments absents ou invalides, groupes, tâches", [
    "kill", "kill -9", "kill abc", "kill -XYZ 1355", "kill -99 1355", "kill -s", "kill -s ABC 1", "kill -n KILL 1", "kill 0", "kill -- -1355", "kill %1",
    "kill 1355 abc 99999 812", "kill ''", "kill -9 $(echo {1..70})",
  ]),
  trial("kill-messages-de-sudo", "sudo kill : messages du programme et non du shell", [
    "sudo kill 99999", RECRUE, "sudo kill abc", "sudo kill %1", "sudo kill -- -5", "sudo kill", "sudo kill -9 812 813; ps -u appli", "sudo -u admin kill 1355",
    "sudo kill -l 9",
  ]),
  trial("kill-arret-et-reprise", "STOP, CONT, signal en attente", [
    "kill -STOP 1355; ps -fp 1355; ps u -p 1355", "kill -TERM 1355; ps x", "kill -CONT 1355; ps -p 1355", "kill -TSTP 1356; ps x", "kill -STOP 1356",
    "kill -9 1356; ps x", "kill -STOP 1310; ps u -p 1310; kill -CONT 1310; ps u -p 1310",
  ]),
  trial("kill-signaux-ignores", "un shell ignore TERM, INT et QUIT ; init et le noyau ignorent tout", [
    "kill 1356; kill -INT 1356; kill -QUIT 1356; ps -p 1356", "kill -CHLD 1355; kill -WINCH 1355; ps -p 1355", "kill -HUP 1356; ps -p 1356", ...TO_ROOT,
    "kill -9 1; kill -9 2 1361; ps -p 1,2,1361", "kill 1340; ps -p 1340", "kill -9 1340; ps -p 1340",
  ]),
  trial("kill-enfants", "le parent d'un processus tué disparaît : init l'adopte", ["ps -fp 1355", "kill -9 1310; ps -fp 1355"]),
  trial("kill-evenements", "un événement par processus qui meurt", [
    "kill 1355", "kill 1355", "kill -0 1356; kill -STOP 1356; kill 1356", "kill -CONT 1356", "kill -9 1356 1322", "echo suite",
  ]),
  trial("kill-dans-une-ligne", "boucle, script, substitution", [
    "for p in 1355 1356; do kill -9 $p; done; ps x", saveFile("k.sh", ["kill -9 1322", "kill abc", "kill $$", "echo suite"]), "bash scripts/k.sh",
    "echo $(kill -9 1310; echo $?)", "ps x",
  ]),
  trial("kill-noms-de-signaux", "alias et signaux temps réel", [
    "kill -l CLD IOT POLL RTMIN+20 RTMAX-1", "kill -l RTMIN+31 RTMAX-31", "kill -l RTMIN-1", "kill -l SIGCLD sigpoll RTMAX-20", "kill -l 34 49 50 64 65",
    "kill -CLD 1355; ps -p 1355", "kill -IOT 1355", "kill -RTMIN+20 1356; ps -p 1356", "kill -POLL 1322", "kill -POLL 99999; echo suite",
  ]),
];

const RESPAWN: Scenario[] = [
  trial("relance-par-cron", "le processus revient à l'action suivante, avec un nouveau numéro, tant que sa tâche existe", [
    "kill 1310; ps x", "ps x", "kill 1355", ...TO_ROOT, "> /var/spool/cron/crontabs/recrue", "exit", "ps x", "kill 1365", "ps x", "echo suite", "ps x",
  ]),
  trial("relance-sans-condition", "respawn: true ; cron arrêté : plus rien ne revient", [
    "kill 1322", "ps x", ...TO_ROOT, "ps -C cron; kill 512", "ps -C cron", "kill 1315", "ps -u admin",
  ]),
  trial("relance-regles-de-cron", "commentaire, réglage, @reboot et autre utilisateur ne relancent rien", [
    ...TO_ROOT, "C=/var/spool/cron/crontabs/recrue; S=/home/recrue/bin/sauvegarde.sh",
    "printf \"# * * * * * $S\\nX=$S\\n@reboot $S\\n* * $S\\n\" > $C; kill 1310", "ps -u recrue", "echo \"* * * * * admin $S\" >> /etc/crontab", "ps -u recrue",
    "echo \"@hourly recrue $S\" > /etc/cron.d/x", "ps -u recrue", "> /etc/cron.d/rapport; kill 1315", "ps -u admin",
  ]),
  trial("relance-evenements", "process_respawned au début de l'action suivante, même sans ps, même un mot de passe", [
    "kill 1322 1310", "echo a", "kill 1322", "su admin", "", "kill -9 1310", { type: "hint" }, "", interrupt, "true",
  ]),
  trial("relance-et-rechargement", "mêmes numéros après une page rechargée", ["kill 1322 1310", reload, "ps x", "kill 1355", reload, reload, "ps x"]),
  trial("relance-d-un-processus-arrete", "arrêté puis tué : il revient en marche, sans signal en attente", [
    "kill -STOP 1310; kill -TERM 1310; ps u -p 1310", "kill -9 1310", "ps x", "ps -fp 1364,1365", "kill -STOP 1365; kill -CONT 1365; ps -p 1365", "kill -STOP 1322; kill 1322; kill -CONT 1322", "ps x",
  ]),
  trial("relance-chaque-jour", "@daily dans la crontab du joueur", [
    ...TO_ROOT, "echo '@daily /home/recrue/bin/sauvegarde.sh' > /var/spool/cron/crontabs/recrue; kill 1310", "ps -u recrue",
  ]),
];

const SERVICES: Scenario[] = [
  trial("service-tue", "processus principal tué : service arrêté ou relancé selon sa règle", [
    "curl -s http://10.10.0.2/", ...TO_ROOT, "ps -C apache2 -f; ps -C nginx -f; ps -C sshd -f", "kill 608; curl http://10.10.0.2/",
    "kill 618; curl -s http://10.10.0.2:8080/", "ps aux", "nmap -p 22,80,8080,9000 10.10.0.2",
  ]),
  trial("service-relance", "KILL : ssh relancé, apache2 relancé, nginx arrêté", [
    ...TO_ROOT, "ps -ef", "kill -9 600 608 618", "ps -ef", "nmap 10.10.0.2", "kill -HUP 512; ps -C cron",
  ]),
  trial("service-ouvrier", "ouvrier tué : son maître en relance un à l'action suivante, sans événement", [
    ...TO_ROOT, "ps -C apache2 -f", "kill -9 609; ps -C apache2 -f", "ps -C apache2 -f", "kill -9 610 608; ps -C apache2 -f",
  ]),
  trial("service-declare", "service déclaré par la mission, processus arrêté", [
    ...TO_ROOT, "nmap -p 9000 10.10.0.2", "kill -STOP 812; nmap -p 9000 10.10.0.2", "kill -CONT 812; nmap -p 9000 10.10.0.2", "kill 813; ps -u appli",
    "kill -9 812; ps -u appli", "nmap -p 9000 10.10.0.2",
  ]),
  trial("service-systeme", "démons de base : toujours relancés", [
    ...TO_ROOT, "kill 233 262 517 540; ps -p 233,262,517,540", "ps -C systemd-journal -f; ps -C systemd-udevd; ps -C agetty", "kill 512; ps -C cron",
  ]),
  trial("service-signaux-propres", "INT et PIPE sont une fin normale, sans relance ; USR1 et ABRT relancent ; udevd l'est toujours", [
    ...TO_ROOT, "kill -PIPE 600; ps -C sshd", "kill -INT 618; ps -C nginx", "kill -USR1 608; ps -C apache2", "kill -ABRT 512; ps -C cron", "kill -PIPE 262; ps -C systemd-udevd",
  ]),
];

const SHELLS: Scenario[] = [
  trial("kill-son-shell", "TERM ignoré, KILL ferme le shell ouvert par su", [
    ...TO_ADMIN, "kill $$; echo encore", "kill -9 $$; echo jamais", "whoami; echo $?", ...TO_ADMIN, "kill -HUP $$", "echo $?", ...TO_ADMIN, "kill -STOP $$",
    "kill -INT $$; echo $?", "whoami",
  ]),
  trial("kill-terminal", "le terminal de la machine du joueur reste ouvert", ["kill -9 $$; echo $?", "kill -TERM $$; echo $?", "ps", "kill -9 1362; kill -STOP 1362", "ps x"]),
  trial("kill-son-shell-ailleurs", "dans un tube, une boucle, une substitution, un script", [
    ...TO_ADMIN, "kill -9 $$ | cat; echo jamais", "whoami", ...TO_ADMIN, "for i in 1 2; do echo $i; kill -9 $$; done; echo jamais", "whoami", ...TO_ADMIN,
    "echo a$(kill -9 $$)b; echo jamais", "whoami", ...TO_ADMIN, "bash -c 'echo a; kill -9 $$; echo jamais'; echo jamais", "whoami", ...TO_ADMIN,
    "echo a > /tmp/x; kill -9 $$ > /tmp/y; echo b > /tmp/x", "whoami; cat /tmp/x",
  ]),
  trial("kill-shell-du-dessous", "tuer un shell ferme ceux ouverts au-dessus", [
    ...TO_ADMIN, "echo $$", "su stagiaire", STAGIAIRE, ...TO_ROOT, "ps -ef", "kill -9 1365", "whoami; ps", ...TO_ROOT, "kill -KILL 1372; echo jamais", "whoami",
  ]),
  trial("kill-lanceur", "tuer su ou sudo ferme leur shell", [
    ...TO_ADMIN, "ps -f", ...TO_ROOT, "ps -ef", "kill -TERM 1364; echo jamais", "whoami", "ps x", ...TO_ROOT, "kill -9 $$ 1355; ps x",
  ]),
  trial("kill-par-sudo", "une commande lancée par sudo ferme son propre shell", [
    "sudo -u admin -s", RECRUE, "echo $$; sudo -u appli kill -9 $$", "sudo -u appli -s", "sudo kill -9 $$; echo jamais", "whoami; ps x",
  ]),
  trial("kill-shell-et-rechargement", "ligne arrêtée par la fermeture du shell, puis page rechargée", [
    "cd /tmp; X=1", ...TO_ADMIN, "echo avant > /tmp/t; cd /srv; kill -9 $$; echo apres > /tmp/t", reload, "cat /tmp/t; pwd; echo $X; whoami", "ps -ef",
  ]),
  trial("kill-message-de-chaque-signal", "texte et code affichés quand un shell est fermé, signal par signal ; 2, 3 et 15 visent le programme su", [
    ...TO_ROOT,
    ...[1, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 16, 24, 25, 26, 27, 29, 30, 31, 34, 64].flatMap((n) => ["su admin", `kill -${n} $$`]),
    ...[2, 3, 15].flatMap((n) => ["su", `kill -${n} $(($$-1))`]),
  ]),
  trial("kill-shell-parmi-d-autres", "les erreurs d'avant sont gardées, les numéros d'après ne sont pas visés", [
    ...TO_ADMIN, "kill -9 abc 99999 $$ 1315", "echo $?; ps -u admin", ...TO_ADMIN, "kill -9 abc $$ 2>/tmp/e", "cat /tmp/e",
  ]),
];

export const PROCESS_SCENARIOS: Scenario[] = [...PS, ...KILL, ...RESPAWN, ...SERVICES, ...SHELLS];
