/**
 * Parties tirées au sort dans le monde d'essai de l'étape 2 (`npm run corpus:fuzz -- --with essai`) : lignes de shell,
 * scripts de plusieurs lignes, changements d'utilisateur, processus, Ctrl+C et pages rechargées.
 */
import type { SavedAction } from "@/engine/game/runActions";
import { interrupt, reload, saveFile } from "../scenario";
import { TRIAL } from "../trial/world";
import { commandList, shellLine } from "./lines/shell";
import type { Random } from "./random";

const cmd = (line: string): SavedAction => ({ type: "cmd", line });

const ACCOUNTS = [...TRIAL.hosts[0].accounts, { user: "recrue", password: "recrue" }];
const USERS = [...ACCOUNTS.map((a) => a.user), "www-data", "personne"];
/** Processus déclarés, services et shells ouverts : numéros proches de ceux du début de la partie. */
const PROCESSES = [1, 2, 512, 600, 608, 609, 618, 812, 813, 1310, 1315, 1322, 1340, 1355, 1356, 1361, 1362, 1363, 1364, 1365, 1366, 1367, 1368, 1370, 99999];
const SIGNALS = ["", "", "-9 ", "-9 ", "-KILL ", "-TERM ", "-HUP ", "-STOP ", "-CONT ", "-0 ", "-s INT ", "-n 15 ", "-ABC "];
const PATHS = [
  "mission.txt", "/etc/shadow", "/etc/sudoers", "/root/flag.txt", "/srv/partage/secret.txt", "/srv/partage/groupe.txt", "/srv/depot/f", "/srv/ferme/x", "/var/log/journal.log",
  "/var/log/prive.log", "rapport.txt", "preuve.txt", "lien", "casse", "nul", "boucle-a", "bin/modele.sh", "bin/args.sh", "/tmp/f", "f",
];
const SUDO_COMMANDS = ["id", "whoami", "cat /etc/shadow", "cat /var/log/journal.log", "ps", "kill 1322", "cd /root", "su", "su - admin", "-l", "-s", "-i", "bash bin/args.sh", "./bin/args.sh", "sudo id", "nul", "true"];
const EXECUTABLES = ["bin/modele.sh", "bin/modele2.sh"];

/** Le mot de passe du compte, ou une autre saisie. */
const passwordOf = (random: Random, user: string) =>
  random.oneIn(5) ? random.pick(["", "faux", "exit", "!!"]) : (ACCOUNTS.find((a) => a.user === user)?.password ?? "x");

function changeUser(random: Random): SavedAction[] {
  const user = random.pick(USERS);
  const line = `su ${random.pick(["", "", "- "])}${user}`;
  return random.oneIn(8) ? [cmd(line), interrupt] : [cmd(line), cmd(passwordOf(random, user))];
}

function runSudo(random: Random): SavedAction[] {
  const target = random.oneIn(3) ? `-u ${random.pick(USERS)} ` : "";
  const after = random.pick(["", "", "", "; echo $?", " | cat", " > /tmp/f"]);
  const line = `sudo ${target}${random.pick(SUDO_COMMANDS)}${after}`;
  // Le mot de passe n'est pas toujours demandé : tapé à l'invite, il devient une commande inconnue.
  return random.oneIn(2) ? [cmd(line)] : [cmd(line), cmd(passwordOf(random, random.pick(["recrue", "recrue", "admin"])))];
}

/** Script de quelques lignes : boucles sur plusieurs lignes, commentaires, parfois une forme qui l'arrête. */
function scriptText(random: Random): string {
  const line = () =>
    random.pick([
      () => commandList(random, 1),
      () => commandList(random, 1),
      () => `for i in ${random.pick(["1 2", '"$@"', "$1 x"])}; do\n  ${commandList(random, 0)}\ndone`,
      () => random.pick(["", "# commentaire", 'echo "$0 $1 $#"', "echo $1 \\\n  suite", "exit 3", "set -e", "read x", "if true; then", "echo )", "kill $$", "cd /tmp", "X=1", "echo a > ~/rapport.txt"]),
    ])();
  return `${random.pick(["#!/bin/bash\n", "#!/bin/sh\n", "", "#!/usr/bin/perl\n"])}${random.list(1, 6, line).join("\n")}${random.oneIn(8) ? "" : "\n"}`;
}

function runScript(random: Random): SavedAction[] {
  const name = random.pick(["a.sh", "b.sh", "d/c.sh"]);
  const run = random.pick([`bash scripts/${name}`, `bash scripts/${name} un "deux trois"`, `source scripts/${name}`, `bash < scripts/${name} | cat -n`, `cat scripts/${name} > ${random.pick(EXECUTABLES)}; ./${random.pick(EXECUTABLES)} x`]);
  return [saveFile(name, scriptText(random)), cmd(run)];
}

const openFile = (random: Random): string =>
  `${random.pick(["cat", "cat", "echo x >", "echo x >>", "test -r", "test -w", "test -x", "bash", "cat <"])} ${random.pick(PATHS)}${random.pick(["", "; echo $?"])}`;

const inspectProcesses = (random: Random): string =>
  random.pick(["ps", "ps x", "ps aux", "ps -ef", "ps | cat", `ps -u ${random.pick(USERS)}`, `ps -fp ${random.pick(PROCESSES)}`, "echo $$", "nmap 10.10.0.2", "ps -C cron,bash"]);

const STEPS: readonly { weight: number; make: (random: Random) => SavedAction[] }[] = [
  { weight: 12, make: (random) => [cmd(shellLine(random))] },
  { weight: 8, make: changeUser },
  { weight: 8, make: runSudo },
  { weight: 8, make: runScript },
  { weight: 8, make: (random) => [cmd(openFile(random))] },
  { weight: 8, make: (random) => [cmd(`kill ${random.pick(SIGNALS)}${random.pick([...PROCESSES.map(String), "$$", "abc"])}${random.pick(["", "", "; echo suite"])}`)] },
  { weight: 6, make: (random) => [cmd(inspectProcesses(random))] },
  { weight: 6, make: (random) => [cmd(random.pick(["exit", "exit", "exit 3", "echo a; exit; echo b", "whoami; pwd; echo $?", "history 3", "!!", "cd", ""]))] },
  { weight: 2, make: () => [interrupt] },
  { weight: 2, make: () => [reload] },
  { weight: 1, make: () => [{ type: "hint" }] },
];

export const trialActions = (random: Random): SavedAction[] => random.list(2, 12, () => random.weighted(STEPS).make(random)).flat();
