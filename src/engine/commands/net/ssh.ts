import { connect } from "../../net/netCalls";
import {
  accountHome,
  findAccount,
  hostKeyFingerprint,
  hostPublicKey,
  isPrivateKey,
  sshAuthMethods,
  sshdConfig,
  sshKeyLogin,
  sshMotd,
  sshPasswordLogin,
} from "../../services/ssh";
import { modeOutput, type ShellMode } from "../../shell/modes";
import type { ExecOutput, ShellSession } from "../../shell/session";
import type { Host } from "../../world/types";
import { VfsError } from "../../world/vfs";
import { unsupportedOption } from "../fs";
import type { Command, CommandResult } from "../types";

/**
 * Client `ssh` (OpenSSH) vers le réseau simulé : vérification de la clé de l'hôte (`known_hosts` de
 * l'utilisateur courant), clés privées (`-i`, puis `~/.ssh/id_*`), puis mot de passe (3 essais, saisie
 * masquée). Une connexion réussie ouvre une session sur l'hôte distant (pile d'hôtes de la session) ;
 * `exit` la referme.
 */

const USAGE = [
  "usage: ssh [-46AaCfGgKkMNnqsTtVvXxYy] [-B bind_interface] [-b bind_address]",
  "           [-c cipher_spec] [-D [bind_address:]port] [-E log_file]",
  "           [-e escape_char] [-F configfile] [-I pkcs11] [-i identity_file]",
  "           [-J destination] [-L address] [-l login_name] [-m mac_spec]",
  "           [-O ctl_cmd] [-o option] [-P tag] [-p port] [-R address]",
  "           [-S ctl_path] [-W host:port] [-w local_tun[:remote_tun]]",
  "           destination [command [argument ...]]",
].join("\n");

const PASSWORD_PROMPTS = 3;
const DEFAULT_IDENTITIES = ["id_rsa", "id_ecdsa", "id_ed25519"];
const CONFIRM_PROMPT = "Are you sure you want to continue connecting (yes/no/[fingerprint])? ";
const CONFIRM_AGAIN = "Please type 'yes', 'no' or the fingerprint: ";

const fail = (stderr: string, exitCode = 255): CommandResult => ({ stdout: "", stderr, exitCode });

/** Une tentative de connexion, de la commande jusqu'à l'ouverture de la session. */
interface Attempt {
  session: ShellSession;
  /** Hôte, utilisateur et dossier personnel d'où part la connexion (`known_hosts`, clés). */
  origin: Host;
  originHome: string;
  target: Host;
  user: string;
  /** Hôte tel que tapé (en minuscules, comme OpenSSH). */
  label: string;
  port: number;
  /** Clés privées à essayer : nom affiché et contenu. */
  identities: { name: string; content: string }[];
}

/** Sortie en cours de construction (plusieurs étapes peuvent écrire avant que la ligne ne rende la main). */
type Out = { stdout: string; stderr: string[]; exitCode: number };

const toOutput = (o: Out): ExecOutput => modeOutput(o.stdout, o.stderr.join("\n"), o.exitCode);

/** Nom de l'hôte dans `known_hosts` (`[hôte]:port` hors du port 22). */
const knownHostName = (a: Attempt) => (a.port === 22 ? a.label : `[${a.label}]:${a.port}`);

function readText(host: Host, path: string): string | null {
  try {
    return host.vfs.read(path);
  } catch (e) {
    if (e instanceof VfsError) return null;
    throw e;
  }
}

function knownHostsPath(a: Attempt): string {
  return `${a.originHome}/.ssh/known_hosts`;
}

function isKnownHost(a: Attempt): boolean {
  const content = readText(a.origin, knownHostsPath(a));
  if (content === null) return false;
  const name = knownHostName(a);
  const key = hostPublicKey(a.target);
  return content.split("\n").some((line) => {
    const [names, ...rest] = line.trim().split(/\s+/);
    return names !== undefined && names.split(",").includes(name) && rest.join(" ") === key;
  });
}

/** Ajoute l'hôte à `known_hosts` ; renvoie le message d'OpenSSH. */
function addKnownHost(a: Attempt): string {
  const path = knownHostsPath(a);
  try {
    a.origin.vfs.mkdirp(`${a.originHome}/.ssh`);
    a.origin.vfs.write(path, `${knownHostName(a)} ${hostPublicKey(a.target)}\n`, true);
  } catch (e) {
    if (!(e instanceof VfsError)) throw e;
    return `Failed to add the host to the list of known hosts (${path}).`;
  }
  return `Warning: Permanently added '${knownHostName(a)}' (ED25519) to the list of known hosts.`;
}

/** Session ouverte : événement, dossier personnel, MOTD, nouvel hôte courant. */
function login(a: Attempt, out: Out): Out {
  const account = findAccount(a.target, a.user);
  const home = account ? accountHome(account) : "/";
  a.session.events.emit({ type: "login_success", host: a.target.ip, service: "ssh", user: a.user });
  let cwd = home;
  if (a.target.vfs.stat(home) !== "dir") {
    out.stderr.push(`Could not chdir to home directory ${home}: No such file or directory`);
    cwd = "/";
  }
  a.session.pushHost({ host: a.target, user: a.user, home, cwd, label: a.label });
  return { ...out, stdout: out.stdout + sshMotd(a.target), exitCode: 0 };
}

/** Authentification une fois la clé de l'hôte acceptée : clés privées, puis mot de passe. */
function authenticate(a: Attempt, out: Out): Out {
  for (const id of a.identities) {
    if (!isPrivateKey(id.content)) {
      out.stderr.push(`Load key "${id.name}": invalid format`);
      continue;
    }
    if (sshKeyLogin(a.target, a.user, id.content)) return login(a, out);
  }
  const cfg = sshdConfig(a.target);
  if (!cfg || !cfg.passwordAuthentication) {
    const methods = cfg ? sshAuthMethods(cfg) : "publickey";
    out.stderr.push(`${a.user}@${a.label}: Permission denied (${methods}).`);
    return { ...out, exitCode: 255 };
  }
  a.session.pushMode(passwordMode(a));
  return out;
}

function passwordMode(a: Attempt): ShellMode {
  let failures = 0;
  return {
    masked: true,
    prompt: () => `${a.user}@${a.label}'s password: `,
    handle(line, session) {
      if (sshPasswordLogin(a.target, a.user, line)) {
        session.popMode();
        return toOutput(login(a, { stdout: "", stderr: [], exitCode: 0 }));
      }
      failures++;
      if (failures < PASSWORD_PROMPTS) return modeOutput("", "Permission denied, please try again.", 0);
      session.popMode();
      const cfg = sshdConfig(a.target);
      const methods = cfg ? sshAuthMethods(cfg) : "publickey,password";
      return modeOutput("", `${a.user}@${a.label}: Permission denied (${methods}).`, 255);
    },
  };
}

function confirmMode(a: Attempt): ShellMode {
  let again = false;
  const fingerprint = hostKeyFingerprint(a.target);
  return {
    prompt: () => (again ? CONFIRM_AGAIN : CONFIRM_PROMPT),
    handle(line, session) {
      const answer = line.trim();
      if (answer.toLowerCase() === "yes" || answer === fingerprint) {
        session.popMode();
        return toOutput(authenticate(a, { stdout: "", stderr: [addKnownHost(a)], exitCode: 0 }));
      }
      if (answer.toLowerCase() === "no") {
        session.popMode();
        return modeOutput("", "Host key verification failed.", 255);
      }
      again = true;
      return modeOutput();
    },
  };
}

type Args = { port: number; identity?: string; login?: string; destination: string } | CommandResult;

function parseArgs(args: string[]): Args {
  let port = 22;
  let identity: string | undefined;
  let login: string | undefined;
  const rest: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (rest.length > 0 || !a.startsWith("-") || a.length === 1) {
      rest.push(a);
      continue;
    }
    const ch = a[1];
    if (ch !== "p" && ch !== "i" && ch !== "l") return unsupportedOption("ssh", `-${ch}`);
    const value = a.length > 2 ? a.slice(2) : args[++i];
    if (value === undefined) return fail(`ssh: option requires an argument -- ${ch}\n${USAGE}`);
    if (ch === "p") {
      const n = /^\d{1,5}$/.test(value) ? Number(value) : 0;
      if (n < 1 || n > 65535) return fail(`Bad port '${value}'`);
      port = n;
    } else if (ch === "i") identity = value;
    else login = value;
  }
  if (rest.length === 0) return fail(USAGE);
  if (rest.length > 1) {
    return fail(
      `(CyberLab) l'exécution d'une commande distante (« ssh hôte commande ») n'est pas simulée : connecte-toi avec « ssh ${rest[0]} », puis tape la commande.`,
    );
  }
  return { port, identity, login, destination: rest[0] };
}

const ssh: Command = {
  name: "ssh",
  summary: "Se connecte à une machine distante (shell sécurisé).",
  manual: [
    "ssh [-p port] [-i clé] [-l utilisateur] [utilisateur@]hôte",
    "",
    "À quoi ça sert : ouvrir un terminal sur une autre machine, à travers une connexion chiffrée.",
    "Une fois connecté, tes commandes (ls, cat, whoami...) s'exécutent sur la machine distante ;",
    "l'invite le montre (ex. admin@web01:~$). « exit » ferme la session et te ramène chez toi.",
    "",
    "À la première connexion, ssh affiche l'empreinte de la clé de la machine et demande si tu lui fais",
    "confiance : réponds « yes ». Puis il demande le mot de passe : rien ne s'affiche pendant que tu le",
    "tapes, c'est normal. Trois essais au maximum. Ctrl+C abandonne la connexion.",
    "",
    "Options :",
    "  -p <port>  port du serveur SSH (22 par défaut)",
    "  -i <clé>   s'authentifie avec une clé privée (fichier) au lieu d'un mot de passe",
    "  -l <nom>   nom d'utilisateur (comme utilisateur@hôte)",
    "",
    "Exemples :",
    "  ssh admin@10.10.0.10            se connecte en tant qu'admin",
    "  ssh -i id_ed25519 deploy@10.10.0.10   se connecte avec une clé privée",
    "",
    "Sans utilisateur, ssh utilise ton nom actuel. Les autres options ne sont pas simulées.",
  ].join("\n"),
  run(ctx) {
    const { session, host: origin, world } = ctx;
    const parsed = parseArgs(ctx.argv.slice(1));
    if ("exitCode" in parsed) return parsed;
    if (!ctx.interactive) {
      return fail("(CyberLab) ssh s'utilise seul sur sa ligne, sans | ni > : tape par exemple « ssh admin@10.10.0.10 ».");
    }
    const at = parsed.destination.lastIndexOf("@");
    const label = (at === -1 ? parsed.destination : parsed.destination.slice(at + 1)).toLowerCase();
    const user = parsed.login ?? (at === -1 ? session.user : parsed.destination.slice(0, at));
    const { port } = parsed;

    const out: Out = { stdout: "", stderr: [], exitCode: 0 };
    const identities: Attempt["identities"] = [];
    const candidates = [
      ...(parsed.identity !== undefined ? [{ name: parsed.identity, path: origin.vfs.resolve(session.cwd, parsed.identity, session.home) }] : []),
      ...DEFAULT_IDENTITIES.map((f) => ({ name: `${session.home}/.ssh/${f}`, path: `${session.home}/.ssh/${f}` })),
    ];
    candidates.forEach((c, i) => {
      const content = readText(origin, c.path);
      if (content !== null) identities.push({ name: c.name, content });
      else if (i === 0 && parsed.identity !== undefined) {
        out.stderr.push(`Warning: Identity file ${c.name} not accessible: No such file or directory.`);
      }
    });

    const conn = connect(world, label, port);
    const refused = () => fail([...out.stderr, `ssh: connect to host ${label} port ${port}: Connection refused`].join("\n"));
    if (!conn.ok) {
      if (conn.error === "unresolved") return fail([...out.stderr, `ssh: Could not resolve hostname ${label}: Name or service not known`].join("\n"));
      if (conn.error === "unreachable") return fail([...out.stderr, `ssh: connect to host ${label} port ${port}: No route to host`].join("\n"));
      return refused();
    }
    if (conn.service.name !== "ssh") {
      return fail(
        [...out.stderr, "kex_exchange_identification: Connection closed by remote host", `Connection closed by ${conn.host.ip} port ${port}`].join("\n"),
      );
    }
    // sshd ne démarre pas avec une configuration invalide : rien n'écoute.
    if (sshdConfig(conn.host) === null) return refused();

    const attempt: Attempt = { session, origin, originHome: session.home, target: conn.host, user, label, port, identities };
    if (!isKnownHost(attempt)) {
      const shown = port === 22 ? `${label} (${conn.host.ip})` : `[${label}]:${port} ([${conn.host.ip}]:${port})`;
      out.stdout = [
        `The authenticity of host '${shown}' can't be established.`,
        `ED25519 key fingerprint is ${hostKeyFingerprint(conn.host)}.`,
        "This key is not known by any other names.",
        "",
      ].join("\n");
      session.pushMode(confirmMode(attempt));
      return { stdout: out.stdout, stderr: out.stderr.join("\n"), exitCode: 0 };
    }
    const done = authenticate(attempt, out);
    return { stdout: done.stdout, stderr: done.stderr.join("\n"), exitCode: done.exitCode };
  },
};

const exit: Command = {
  name: "exit",
  summary: "Ferme la session distante (ssh) et revient à la machine précédente.",
  manual: [
    "exit [code]",
    "",
    "À quoi ça sert : quitter le shell courant. Après une connexion ssh, exit ferme la session sur la",
    "machine distante et te ramène sur la machine d'où tu t'étais connecté (l'invite change).",
    "Sur ta propre machine (kali), exit ne ferme rien dans CyberLab.",
    "",
    "Exemple : exit",
  ].join("\n"),
  run({ argv, session, interactive }) {
    if (argv.length > 2) return { stdout: "", stderr: "bash: exit: too many arguments", exitCode: 1 };
    let exitCode = 0;
    let stderr = "";
    const arg = argv[1];
    if (arg !== undefined) {
      if (/^[+-]?\d{1,18}$/.test(arg)) exitCode = ((Number(arg) % 256) + 256) % 256;
      else {
        stderr = `bash: exit: ${arg}: numeric argument required`;
        exitCode = 2;
      }
    }
    // Dans un tube, exit ne quitte qu'un sous-shell.
    if (!interactive) return { stdout: "", stderr, exitCode };
    const frame = session.popHost();
    if (!frame) return { stdout: "logout\n(CyberLab) Tu es déjà sur ta machine.\n", stderr, exitCode };
    return { stdout: `logout\nConnection to ${frame.label} closed.\n`, stderr, exitCode };
  },
};

export const sshCommands: Command[] = [ssh, exit];
