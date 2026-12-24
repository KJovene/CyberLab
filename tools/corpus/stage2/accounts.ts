/** Changer d'utilisateur : su, sudo, exit, droits de chacun, règles de sudoers. */
import { interrupt, reload, repeat, trial, type Scenario } from "../scenario";
import { passwordOf, TO_ADMIN, TO_ROOT } from "../trial/passwords";

const RECRUE = passwordOf("recrue");
const ADMIN = passwordOf("admin");
const STAGIAIRE = passwordOf("stagiaire");
const FANTOME = passwordOf("fantome");
const ROOT = passwordOf("root");

const SU: Scenario[] = [
  trial("su-reussi", "su utilisateur : nouvelle identité, même dossier ; exit revient", [
    ...TO_ADMIN, "whoami; pwd; id", "cat /srv/partage/secret.txt", "echo $HOME $USER $LOGNAME $SHELL $PWD", "cd; pwd", "exit", "whoami; pwd",
  ]),
  trial("su-refuse", "mauvais mot de passe, vide, compte verrouillé, sans mot de passe", [
    "su admin", "mauvais", "echo $?", "su admin", "", "su appli", "x", "su www-data", "", "su", "recrue", "whoami",
  ]),
  trial("su-shell-de-connexion", "su -, su -l, --login : dossier et variables du compte", [
    "cd /tmp; export X=1; Y=2", "su - admin", ADMIN, "pwd; env; echo [$Y]", "exit", "su -l stagiaire", STAGIAIRE, "pwd", "exit", "su --login", ROOT,
    "pwd; echo $PATH", "exit",
  ]),
  trial("su-environnement", "sans tiret, les variables du shell suivent", [
    "X=1; export Y=2; cd logs", "su stagiaire", STAGIAIRE, "echo [$X] [$Y] $PWD $OLDPWD; env", "X=3; export Z=4; umask 077", "exit", "echo [$X] [$Z]; umask",
    ...TO_ROOT, "echo $USER $LOGNAME $HOME; whoami", "exit",
  ]),
  trial("su-erreurs", "utilisateur inconnu, options, arguments en trop, ligne composée", [
    "su personne", "su admin x", "su -c id admin", "su -x", "echo a; su admin", "su admin > f", "su admin | cat", "X=1 su admin",
    "for i in 1; do su admin; done", "echo $(su admin)", "whoami", "su - - admin", interrupt,
  ]),
  trial("su-dossier-absent", "compte sans dossier personnel, nom accentué dans le mot de passe, shell sans connexion", [
    "su - fantome", FANTOME, "pwd; cd; echo $?", "exit", "su fantome", "Boùh!42", "su fantome", FANTOME, "echo $HOME; echo ~", "exit",
  ]),
  trial("su-imbriques", "plusieurs shells l'un sur l'autre", [
    ...TO_ADMIN, "su stagiaire", STAGIAIRE, "whoami; echo $$", ...TO_ROOT, "su recrue", "whoami", "exit", "exit", "exit", "whoami", "exit; whoami", "whoami",
    "exit",
  ]),
  trial("su-depuis-root", "root change d'utilisateur sans mot de passe, même verrouillé", [
    ...TO_ROOT, "su appli", "whoami; echo $SHELL $HOME", "exit", "su - appli", "pwd", "exit", "su nobody", "id; cd", "exit", "exit",
  ]),
  trial("su-evenements", "user_switched seulement quand le shell s'ouvre", ["su admin", "non", ...TO_ADMIN, "su recrue", RECRUE, "exit", "exit", "su personne"]),
  trial("su-interrompu", "Ctrl+C pendant le mot de passe : code 130, retour à l'invite", [
    "su admin", interrupt, "echo $?", interrupt, "su admin", interrupt, ...TO_ADMIN, "sudo id", interrupt, "whoami",
  ]),
  trial("su-saisie-de-commandes", "ce qui est tapé à l'invite du mot de passe n'est jamais exécuté ni gardé dans l'historique", [
    "echo avant", "su admin", "echo piège > /tmp/x; whoami", "su admin", "!!", "su admin", ` ${ADMIN}`, "cat /tmp/x", "history",
  ]),
];

const EXIT: Scenario[] = [
  trial("exit-listes", "exit arrête la ligne ; dans un tube ou une substitution, il ne ferme rien", [
    ...TO_ADMIN, "echo a; exit; echo jamais", "whoami", ...TO_ADMIN, "exit | cat; echo $(exit 3); whoami",
    "for i in 1 2; do echo $i; exit 5; done; echo jamais", "echo $?; whoami",
  ]),
  trial("exit-messages", "exit ou logout, codes, erreurs", [
    "su - admin", ADMIN, "exit", ...TO_ADMIN, "exit 7", "echo $?", ...TO_ADMIN, "exit abc", "echo $?", ...TO_ADMIN, "false", "exit", "echo $?", ...TO_ADMIN,
    "exit 1 2", "whoami", "exit > f", "whoami; cat f",
  ]),
  trial("exit-etat-du-shell", "dossier, umask et variables du shell d'avant", [
    "cd /tmp; umask 027; X=1", ...TO_ADMIN, "cd /srv; umask 0; X=2; unset HOME", "exit", "pwd; umask; echo $X $HOME",
  ]),
];

const SUDO: Scenario[] = [
  trial("sudo-mot-de-passe", "demandé, trois essais, retenu ensuite", [
    "sudo cat /root/flag.txt", RECRUE, "sudo cat /root/flag.txt", "echo a; sudo whoami; sudo id -u | cat", "sudo -k", "sudo whoami; echo fin", "sudo whoami",
    "a", "b", "c", "echo $?", "sudo whoami", "", RECRUE,
  ]),
  trial("sudo-authentification", "retenue pour un utilisateur dans un shell, oubliée par -k et -K", [
    "sudo whoami", RECRUE, ...TO_ADMIN, "su recrue", RECRUE, "sudo whoami", RECRUE, "exit", "exit", "sudo whoami", "sudo -K; echo $?", "sudo whoami", interrupt,
  ]),
  // Une seconde par action. L'authentification de recrue sert à la seconde 3, celle d'admin date de la seconde 4 ; à 902,
  // celle de recrue a 899 s et sert encore ; à 904, elle vaut toujours, mais celle d'admin a 900 s.
  trial("sudo-expiration", "authentification retenue moins de 900 secondes, comptées depuis son dernier usage", [
    "sudo whoami", RECRUE, "sudo -u admin sudo cat /etc/hosts", ADMIN, ...repeat(897, { type: "cmd", line: ":" }),
    "sudo whoami", ":", "sudo -u admin sudo cat /etc/hosts", interrupt,
  ]),
  trial("sudo-sans-mot-de-passe", "NOPASSWD : permis partout sur une ligne", [
    "sudo id", "sudo cat /var/log/journal.log | cat -n", "for f in /var/log/journal.log; do sudo cat $f; done; echo ok", "echo $(sudo id -u)",
    "sudo id > f; cat f", "sudo cat /var/log/prive.log", RECRUE, "sudo cat /etc/shadow; echo fin",
  ]),
  trial("sudo-liste", "sudo -l pour chacun", [
    "sudo -l", ...TO_ADMIN, "sudo -l", "exit", "su stagiaire", STAGIAIRE, "sudo -l", "exit", "su fantome", FANTOME, "sudo -l", FANTOME, "sudo id", FANTOME,
    "exit", ...TO_ROOT, "sudo -l",
  ]),
  trial("sudo-autre-utilisateur", "-u nom, collé ou séparé, inconnu, absent", [
    "sudo -u admin whoami", RECRUE, "sudo -uadmin cat /srv/partage/secret.txt", "sudo -u appli id", "sudo -u personne id", "sudo -u", "sudo -u admin -l",
    "sudo -u root whoami", "sudo -u www-data whoami",
  ]),
  trial("sudo-shells", "sudo -i, sudo -s, sudo su", [
    "sudo -i", RECRUE, "whoami; pwd; echo $HOME $USER", "exit", "sudo -s", "whoami; pwd; echo $HOME $USER $LOGNAME", "exit", "sudo su", "whoami", "exit",
    "sudo su - admin", "whoami; pwd", "exit", "sudo -u admin -s", "whoami; cd", "exit", "sudo -i id", "sudo -s -u", "whoami",
  ]),
  trial("sudo-seul-sur-sa-ligne", "un shell ou un mot de passe demandé dans une ligne composée est refusé sans changer d'identité", [
    "sudo -i; whoami", "echo a | sudo -s", "sudo pwd | cat", "sudo su; whoami", "sudo id; sudo sudo -i", "sudo sudo -i", RECRUE, "sudo sudo -i",
    "sudo -u admin sudo -s", "sudo sudo -iu admin", "sudo sudo -u admin -i",
    "sudo sudo -uadmin -s; whoami", "sudo sudo -u -i id", "sudo sudo -l", "sudo whoami; echo fin", "sudo su; whoami",
  ]),
  trial("sudo-commandes-introuvables", "commandes internes, scripts, absentes", [
    "sudo cd /root", RECRUE, "sudo foo", "sudo ./bin/modele.sh", "sudo bash bin/modele.sh", "sudo bash -c id", "sudo bash", "sudo export A=1", "sudo exit",
    "sudo source x", "sudo ./absent", "sudo /usr/bin/foo", "sudo echo a", "sudo true; echo $?", "sudo false; echo $?", "sudo umask", "sudo history",
  ]),
  trial("sudo-options", "options refusées, aide d'usage, fin des options", [
    "sudo", "sudo -k", "sudo -E id", "sudo --user admin id", "sudo -- id", "sudo -lk", "sudo -", RECRUE, "sudo -h", "sudo A=1 id",
  ]),
  trial("sudo-droits", "la commande a l'identité cible, les redirections celle du joueur", [
    "sudo cat /root/flag.txt > flag; cat flag", "sudo cat /root/flag.txt", RECRUE, "sudo cat /root/flag.txt > flag; cat flag", "sudo echo x > /etc/essai",
    "sudo cat < /root/flag.txt", "echo a | sudo cat - /root/flag.txt", "sudo test -r /root/flag.txt; echo $?", "sudo -u admin cat mission.txt",
    "sudo cat absent",
  ]),
  trial("sudo-chemin-du-programme", "règle écrite avec le chemin, /bin et /usr/bin confondus, arguments exigés", [
    ...TO_ADMIN, "sudo cat /etc/hosts", ADMIN, "sudo /bin/cat /etc/hosts", "sudo /usr/bin/ps -p 1", "sudo cat /etc/shadow", "sudo id",
    "sudo -u appli cat /opt/appli/app.conf", "sudo -u appli -s", "whoami", "sudo whoami", "sudo whoami x; echo fin", "sudo kill -0 1; echo $?", "sudo kill",
    "exit", "sudo -u recrue id", interrupt,
  ]),
  trial("sudo-imbrique", "sudo sudo … : chaque utilisateur a sa propre authentification", [
    "sudo sudo id", RECRUE, "sudo -u admin sudo cat /etc/hosts", ADMIN, "sudo -u admin sudo cat /etc/hosts; echo fin", "sudo sudo sudo whoami",
    `sudo ${"sudo ".repeat(70)}id`,
  ]),
  trial("sudo-evenements", "user_switched et commande lancée, seulement si elle démarre", [
    "sudo id", "sudo whoami", "non", RECRUE, "sudo foo", "sudo cat absent", "sudo -s", "exit", "sudo -u admin id", "whoami",
  ]),
  trial("sudo-dernier-code", "$? après un mot de passe, après la commande", [
    "false", "sudo whoami", RECRUE, "echo $?", "sudo cat absent", "echo $?", "sudo -k", "sudo false", "echo $?", RECRUE, "echo $?",
  ]),
  trial("sudo-options-collees", "-iu nom, -su nom, -u nom -i", [
    "sudo -iu admin", RECRUE, "whoami; pwd; echo $HOME $USER", "exit", "sudo -su admin", "whoami; pwd; echo $HOME $USER", "exit", "sudo -u admin -i", "pwd",
    "exit", "sudo -siu admin", "pwd", "exit", "sudo -isu admin", "pwd", "exit", "sudo -lu admin", "sudo -iu admin; whoami", "sudo -uadmin -s", "whoami",
  ]),
  trial("sudo-limite-apres-mot-de-passe", "limite atteinte ou shell tué par la commande qui suit le mot de passe : $? de la ligne suivante", [
    `${"sudo ".repeat(71)}id`, RECRUE, "echo $?", "true", `${"sudo ".repeat(71)}id`, "echo $?", ...TO_ADMIN, "su recrue", RECRUE, "sudo kill -9 $$", RECRUE,
    "echo $?", "whoami",
  ]),
];

/** Fichier de règles remplacé par root, puis essayé par recrue. */
const withRules = (rules: string, ...lines: string[]) => [...TO_ROOT, `printf '${rules}' > /etc/sudoers`, "exit", ...lines];

const SUDOERS: Scenario[] = [
  trial("sudoers-absents", "fichier vide, utilisateur absent des règles, autre machine", withRules(
    "", "sudo -l", RECRUE, "sudo id", RECRUE,
    ...withRules("recrue web01=(ALL) ALL\\nrecrue kali=(root) NOPASSWD: /usr/bin/id\\n", "sudo -l", "sudo id", "sudo whoami", RECRUE),
    ...withRules("recrue 10.10.0.2 = NOPASSWD: /bin/id\\n", "sudo -l; sudo id"),
  )),
  trial("sudoers-derniere-regle", "la dernière entrée qui correspond l'emporte ; !commande interdit", withRules(
    "recrue ALL=(ALL) NOPASSWD: ALL\\nrecrue ALL=(ALL) PASSWD: /usr/bin/id, NOPASSWD: !/usr/bin/whoami\\n", "sudo -l", "sudo pwd", "sudo id; echo fin",
    "sudo whoami", RECRUE, "sudo id", ...withRules("recrue ALL=NOPASSWD: !/usr/bin/id, /usr/bin/id\\n", "sudo id; sudo -l"),
  )),
  trial("sudoers-arguments", "motifs d'arguments, sans argument, suite exacte", withRules(
    "recrue ALL=NOPASSWD: /usr/bin/cat /var/log/*, /usr/bin/whoami \"\", /usr/bin/id -u admin, /usr/bin/echo a*b*c\\n", "sudo cat /var/log/journal.log",
    "sudo cat /var/log/../../root/flag.txt", "sudo cat; echo fin", "sudo whoami; sudo id -u admin; sudo echo a1b2c", "sudo whoami x; echo fin",
    "sudo id -u; echo fin", "sudo echo abcd; echo fin", "sudo -l",
  )),
  trial("sudoers-cibles", "(utilisateurs : groupes), listes, étiquettes sans effet", withRules(
    "recrue , admin ALL = (admin, appli : projet) NOPASSWD: SETENV: /usr/bin/whoami, (: projet) /usr/bin/id\\n", "sudo -l",
    "sudo -u admin whoami; sudo -u appli whoami", "sudo whoami; echo fin", "sudo id", "sudo -u admin id; echo fin", "whoami",
  )),
  trial("sudoers-groupes", "%groupe, uid, ALL, groupe inconnu", withRules(
    "%%projet ALL=NOPASSWD: /usr/bin/id\\n%%personne ALL=NOPASSWD: ALL\\n%%sudo ALL=NOPASSWD: /usr/bin/pwd\\nALL ALL=NOPASSWD: /usr/bin/true\\n#1002 ALL=NOPASSWD: /usr/bin/whoami\\n",
    "sudo -l", "sudo pwd; sudo true; echo $?", "sudo id; echo fin", "su stagiaire", STAGIAIRE, "sudo -l", "sudo id; sudo whoami",
  )),
  trial("sudoers-regles-ecartees", "règles non simulées qui ne restreignent rien : écartées avec un avertissement", withRules(
    "Defaults:recrue !lecture\\nDefaults>root x\\nrecrue ALL=(ALL) NOPASSWD: id\\n!recrue ALL=ALL\\nADMINS ALL=ALL\\nrecrue ALL=NOPASSWD: /usr/bin/id\\n+res ALL=ALL\\nrecrue ALL=(OPS) ALL\\n",
    "sudo id", "sudo -l", "sudo whoami", RECRUE,
  )),
  trial("sudoers-refus-par-prudence", "règle non simulée qui pouvait restreindre : sudo refusé à ceux qu'elle vise", withRules(
    "Cmnd_Alias SHELLS = /bin/bash\\nrecrue ALL=(ALL) NOPASSWD: ALL, !SHELLS\\nadmin ALL=NOPASSWD: ALL\\n", "sudo id", "sudo -l", "sudo -s", ...TO_ADMIN,
    "sudo id", "exit", ...withRules("ALL ALL=NOPASSWD: ALL\\nn importe quoi\\n", "sudo id"),
    ...withRules("#1000 ALL=NOPASSWD: !/usr/bin/su\\nALL ALL=NOPASSWD: /usr/bin/id\\n", "sudo id", ...TO_ADMIN, "sudo id"),
  )),
  trial("sudoers-syntaxe", "lignes coupées, commentaires, espaces, plusieurs hôtes, parenthèse ouverte", withRules(
    "  recrue   ALL = ( root ) NOPASSWD : /usr/bin/id , \\\\\\n  /usr/bin/pwd # fin\\nadmin ALL=ALL : web=ALL\\nstagiaire ALL=(root /usr/bin/id\\nDefaults env_reset,insults, x += \"a:b\"\\n",
    "sudo -l; sudo id; sudo pwd", ...TO_ADMIN, "sudo id", ADMIN, "exit", "su stagiaire", STAGIAIRE, "sudo id", STAGIAIRE,
  )),
  trial("sudoers-inclusions", "@include, #include, @includedir, fichiers ignorés, boucle d'inclusions", [
    ...TO_ROOT, "printf 'recrue ALL=NOPASSWD: /usr/bin/id\\n@include autres\\n#includedir /etc/sudoers.d\\n' > /etc/sudoers",
    "printf 'recrue ALL=NOPASSWD: /usr/bin/pwd\\n@include /etc/autres\\n@include absent\\n' > /etc/autres",
    "echo 'recrue ALL=NOPASSWD: /usr/bin/whoami' > /etc/sudoers.d/zz", "echo 'recrue ALL=NOPASSWD: ALL' > /etc/sudoers.d/a.conf", "exit", "sudo -l",
    "sudo id; sudo pwd; sudo whoami", "sudo true; echo fin",
  ]),
  trial("sudoers-alias-et-etiquettes", "définitions d'alias sans effet, étiquettes qui n'autorisent pas sans mot de passe", withRules(
    "User_Alias A = recrue\\nHost_Alias H = kali\\nRunas_Alias R = root\\nCmd_Alias C = /bin/id\\nrecrue ALL=NOPASSWD: NOEXEC: /usr/bin/id, PASSWD: LOG_INPUT: /usr/bin/pwd, NOPASSWD:MAIL:FOLLOW:/usr/bin/true, EXEC: NOSETENV: /usr/bin/whoami\\n",
    "sudo -l", "sudo id; sudo true; echo $?", "sudo whoami; sudo pwd", "sudo pwd", RECRUE,
    ...withRules(
      "recrue ALL=NOPASSWD: NOLOG_INPUT: /usr/bin/id, LOG_OUTPUT: /usr/bin/pwd, NOLOG_OUTPUT: /usr/bin/true, NOMAIL: /usr/bin/whoami, NOFOLLOW: /usr/bin/false\\n",
      "sudo -l",
    ),
  )),
  trial("sudoers-alias-utilises", "règle qui cite un alias d'utilisateur, d'hôte ou de cible", withRules(
    "User_Alias A = recrue\\nA ALL=NOPASSWD: ALL\\nrecrue H=NOPASSWD: ALL\\nrecrue ALL=(R) NOPASSWD: ALL\\nrecrue ALL=(ALL:G) NOPASSWD: ALL\\nrecrue ALL=NOPASSWD: /usr/bin/id\\n",
    "sudo -l; sudo id", "sudo pwd; echo fin", ...withRules("H=NOPASSWD: ALL\\nrecrue ALL ALL=ALL\\nrecrue ALL=NOPASSWD: /usr/bin/id\\n", "sudo id"),
  )),
];

const FILES_OF_ACCOUNTS: Scenario[] = [
  trial("comptes-fichiers", "/etc/passwd, /etc/group et /etc/shadow générés depuis les comptes", [
    "cat /etc/passwd /etc/group", "cat /etc/shadow", ...TO_ROOT, "cat /etc/shadow", "cat /etc/sudoers.d/appli",
  ]),
  trial("comptes-modifies", "fichiers de comptes changés par root : relus à chaque besoin", [
    ...TO_ROOT, "echo 'invite:x:1500:1500::/tmp:/bin/sh' >> /etc/passwd", "echo 'invites:x:1500:recrue,admin' >> /etc/group", "id invite; id recrue",
    "su invite", "id; echo $SHELL ~", "exit", "echo mauvaise:ligne >> /etc/passwd", "id mauvaise", "> /etc/group; id", "> /etc/passwd; id; id admin", "exit",
    "id; whoami", "su invite",
  ]),
  trial("comptes-droits", "ce que chacun peut lire, écrire et traverser", [
    "cat /srv/partage/groupe.txt /srv/partage/public.txt", "echo a > /srv/depot/a; test -G /srv/depot/a; echo $?", "su stagiaire", STAGIAIRE,
    "cat /srv/partage/groupe.txt; cat /srv/partage/secret.txt", "cat /home/recrue/mission.txt; cd /home/recrue", "echo b >> /srv/depot/a",
    "echo c > /srv/depot/c; test -G /srv/depot/c; echo $?", "exit", "cat /srv/depot/*", ...TO_ROOT,
    "cat /srv/prive/f /srv/partage/secret.txt /home/admin/notes.txt", "echo root > /srv/ferme/r; cat /srv/ferme/r",
    "/home/recrue/bin/sans-x.sh; /home/recrue/bin/modele.sh",
  ]),
  trial("comptes-objectifs", "objectifs et chemins de la mission d'essai", [
    "cat mission.txt", "bash bin/rapport.sh; cat rapport.txt", "sudo -i", RECRUE, "cat flag.txt", "submit CYBERLAB{monde_d_essai}", "exit",
  ]),
  trial("comptes-objectifs-par-su", "autre chemin, indices, flag validé depuis un autre shell", [
    { type: "hint" }, "hint", ...TO_ROOT, { type: "hint" }, "submit CYBERLAB{monde_d_essai}", { type: "hint" }, { type: "hint" }, "exit", "submit non",
  ]),
  trial("comptes-rechargement", "page rechargée dans un shell ouvert, au milieu d'un mot de passe", [
    "cd /tmp; X=1", "su admin", reload, ADMIN, "Y=2; cd /srv", reload, "whoami; pwd; echo $X $Y", "sudo cat /etc/hosts", "faux", reload, "faux", ADMIN, reload,
    "sudo cat /etc/hosts", "exit", reload, "pwd; echo $X [$Y]", "history",
  ]),
];

export const ACCOUNT_SCENARIOS: Scenario[] = [...SU, ...EXIT, ...SUDO, ...SUDOERS, ...FILES_OF_ACCOUNTS];
