import { connect } from "../../net/netCalls";
import {
  ftpBanner,
  ftpChdir,
  ftpList,
  ftpLogin,
  ftpRealPath,
  ftpRetrieve,
  ftpUserCheck,
  type FtpIdentity,
} from "../../services/ftp";
import { modeOutput, type ShellMode } from "../../shell/modes";
import type { ExecOutput, ShellSession } from "../../shell/session";
import type { Host } from "../../world/types";
import { VfsError, vfsMessage } from "../../world/vfs";
import { unsupportedOption } from "../fs";
import { aloneOnLine } from "../limits";
import type { Command, CommandResult } from "../types";

/**
 * Client `ftp` (GNU/netkit) vers le service vsftpd simulé. Programme interactif : l'invite `Name (…)`,
 * le mot de passe (masqué) puis `ftp> ` sont un seul mode du shell ; chaque ligne reste une action `cmd`.
 * Le client écrit tout sur stdout, comme le vrai.
 */

const USAGE = "usage: ftp [-46AadefginpRtvV] [-N netrc] [-o outfile] [-P port] [-r retry] [-s srcaddr] [host [port]]";
const LOGIN_FAILED = "ftp: Login failed";
const PORT_OK = "200 PORT command successful. Consider using PASV.";
const NOT_SIMULATED = new Set([
  "mget", "mput", "mls", "mdir", "mkdir", "rmdir", "delete", "mdelete", "rename", "lcd", "append", "chmod", "umask",
  "passive", "prompt", "status", "system", "size", "idle", "open", "close", "disconnect", "reget", "restart", "newer", "nlist",
  "hash", "debug", "verbose", "glob", "macdef", "account", "type", "cr", "case", "ntrans", "nmap", "runique", "sunique", "site", "quote",
]);

const HELP = [
  "Commands may be abbreviated.  Commands are:",
  "",
  "!\t\tdir\t\tmdelete\t\tqc\t\tsite",
  "$\t\tdisconnect\tmdir\t\tsendport\tsize",
  "account\t\texit\t\tmget\t\tput\t\tstatus",
  "append\t\tform\t\tmkdir\t\tpwd\t\tstruct",
  "ascii\t\tget\t\tmls\t\tquit\t\tsunique",
  "bell\t\tglob\t\tmode\t\tquote\t\tsystem",
  "binary\t\thash\t\tmodtime\t\trecv\t\ttenex",
  "bye\t\thelp\t\tmput\t\treget\t\ttick",
  "case\t\tidle\t\tnewer\t\trstatus\t\ttrace",
  "cd\t\timage\t\tnmap\t\trhelp\t\ttype",
  "cdup\t\tipany\t\tnlist\t\trename\t\tuser",
  "chmod\t\tipv4\t\tntrans\t\treset\t\tumask",
  "close\t\tipv6\t\topen\t\trestart\t\t?",
  "cr\t\tlcd\t\tprompt\t\trmdir",
  "delete\t\tls\t\tpassive\t\trunique",
  "debug\t\tmacdef\t\tproxy\t\tsend",
  "",
  "(CyberLab) commandes simulées : ls, dir, cd, pwd, get, put, user, binary, ascii, help, bye, quit, exit.",
].join("\n");

const fail = (stderr: string, exitCode = 1): CommandResult => ({ stdout: "", stderr, exitCode });

const lines = (...l: string[]) => l.join("\n") + "\n";


interface Client {
  target: Host;
  /** Hôte d'où part la connexion (reçoit les fichiers téléchargés). */
  origin: Host;
  label: string;
  localUser: string;
  /** Nom de l'utilisateur en cours de saisie (entre `USER` et `PASS`). */
  pending?: string;
  identity?: FtpIdentity;
  cwd: string;
  /** Le serveur a fermé la connexion (`500 OOPS`). */
  closed: boolean;
}

type Stage = "name" | "password" | "cmd";

function ftpMode(c: Client, owner: ShellSession): ShellMode {
  let stage: Stage = "name";
  /** La connexion en cours vient de `ftp <hôte>` (et non de `user` à l'invite ftp>). */
  let initialLogin = true;

  const namePrompt = () => `Name (${c.label}:${c.localUser}): `;

  /** `USER` : refus immédiat ou demande du mot de passe. */
  function sendUser(user: string): ExecOutput {
    const check = ftpUserCheck(c.target, user);
    if (check === "denied") {
      stage = "cmd";
      return modeOutput(lines("530 Permission denied.", LOGIN_FAILED));
    }
    if (check === "anonymous-only") {
      stage = "cmd";
      return modeOutput(lines("530 This FTP server is anonymous only.", LOGIN_FAILED));
    }
    c.pending = user;
    stage = "password";
    return modeOutput(lines("331 Please specify the password."));
  }

  /** `PASS` : connexion, ou échec. */
  function sendPassword(session: ShellSession, password: string): ExecOutput {
    const user = c.pending ?? "";
    c.pending = undefined;
    stage = "cmd";
    const id = ftpLogin(c.target, user, password);
    if (!id) return modeOutput(lines("530 Login incorrect.", LOGIN_FAILED));
    if (c.target.vfs.kind(ftpRealPath(id, id.start)) !== "dir") {
      // vsftpd : impossible d'entrer dans le dossier de départ → coupe la connexion.
      c.closed = true;
      return modeOutput(lines(`500 OOPS: cannot change directory:${ftpRealPath(id, id.start)}`, "Login failed.", "421 Service not available, remote server has closed connection"));
    }
    c.identity = id;
    c.cwd = id.start;
    session.events.emit({ type: "login_success", host: c.target.ip, service: "ftp", user });
    return modeOutput(lines("230 Login successful.", "Remote system type is UNIX.", "Using binary mode to transfer files."));
  }

  function list(args: string[], ctx: ShellSession): ExecOutput {
    let all = false;
    const paths: string[] = [];
    for (const a of args) {
      if (a.startsWith("-") && a.length > 1) {
        for (const ch of a.slice(1)) {
          if (ch === "a") all = true;
          else if (ch !== "l") return modeOutput(unsupportedOption("ls", `-${ch}`).stderr + "\n");
        }
      } else paths.push(a);
    }
    if (paths.length > 1) return modeOutput("(CyberLab) ls n'accepte qu'un seul chemin dans ce simulateur.\n");
    const rows = ftpList(c.target, c.identity!, c.cwd, paths[0], all, ctx.world.clock());
    if (rows === null) return modeOutput(lines(PORT_OK, "550 Failed to open file."));
    return modeOutput(lines(PORT_OK, "150 Here comes the directory listing.", ...rows, "226 Directory send OK."));
  }

  function get(args: string[], session: ShellSession): ExecOutput {
    if (args.length < 1 || args.length > 2) return modeOutput("usage: get remote-file [ local-file ]\n");
    const remote = args[0];
    const localArg = args[1] ?? remote.slice(remote.lastIndexOf("/") + 1);
    const head = `local: ${localArg} remote: ${remote}`;
    if (localArg === "") return modeOutput(lines(head, PORT_OK, "550 Failed to open file."));
    const file = ftpRetrieve(c.target, c.identity!, c.cwd, remote);
    if (!file) return modeOutput(lines(head, PORT_OK, "550 Failed to open file."));
    const name = remote.slice(remote.lastIndexOf("/") + 1);
    const bytes = new TextEncoder().encode(file.content).length;
    const opening = `150 Opening BINARY mode data connection for ${name} (${bytes} bytes).`;
    // Le serveur a lu le fichier, même si l'écriture locale échoue ensuite.
    session.events.emit({ type: "file_read", host: c.target.ip, path: file.real });
    const dest = c.origin.vfs.resolve(session.cwd, localArg, session.home);
    const existed = c.origin.vfs.stat(dest, session.cred) !== null;
    try {
      // Fichier local écrit avec l'identité du shell (droits 0666 moins l'umask, comme le client ftp).
      c.origin.vfs.write(dest, file.content, { cred: session.cred, mode: 0o666 & ~session.umask });
    } catch (e) {
      if (!(e instanceof VfsError)) throw e;
      return modeOutput(lines(head, PORT_OK, opening, `local: ${localArg}: ${vfsMessage(e.code)}`));
    }
    if (c.origin.vfs.stat(dest, session.cred)?.device === undefined) {
      session.events.emit({ type: existed ? "file_modified" : "file_created", host: c.origin.ip, path: dest });
    }
    // Durée affichée fixe (0.00 s) : débit déterministe, octets / 1,024 ms.
    const rate = (bytes / 1.024).toFixed(4);
    return modeOutput(lines(head, PORT_OK, opening, "226 Transfer complete.", `${bytes} bytes received in 0.00 secs (${rate} kB/s)`));
  }

  function put(args: string[], session: ShellSession): ExecOutput {
    if (args.length < 1 || args.length > 2) return modeOutput("usage: put local-file [ remote-file ]\n");
    const local = args[0];
    const abs = c.origin.vfs.resolve(session.cwd, local, session.home);
    try {
      c.origin.vfs.read(abs, session.cred);
    } catch (e) {
      if (!(e instanceof VfsError)) throw e;
      return modeOutput(`local: ${local}: ${vfsMessage(e.code)}\n`);
    }
    return modeOutput(lines(`local: ${local} remote: ${args[1] ?? local}`, PORT_OK, "550 Permission denied."));
  }

  function command(line: string, session: ShellSession): ExecOutput {
    const words = line.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) return modeOutput();
    const [first, ...args] = words;
    const cmd = first.toLowerCase();
    switch (cmd) {
      case "bye":
      case "quit":
      case "exit":
        session.popMode();
        return modeOutput(c.closed || !c.identity ? "" : "221 Goodbye.\n");
      case "help":
      case "?":
        return modeOutput(HELP + "\n");
      case "binary":
      case "image":
        return modeOutput(c.closed ? "Not connected.\n" : "200 Switching to Binary mode.\n");
      case "ascii":
        return modeOutput(c.closed ? "Not connected.\n" : "200 Switching to ASCII mode.\n");
      case "user":
        if (c.closed) return modeOutput("Not connected.\n");
        if (c.identity) return modeOutput("(CyberLab) pour changer de compte, quitte (bye) puis reconnecte-toi.\n");
        initialLogin = false;
        if (args.length === 0) {
          stage = "name";
          return modeOutput();
        }
        return sendUser(args[0]);
      case "ls":
      case "dir":
      case "cd":
      case "pwd":
      case "get":
      case "recv":
      case "put":
      case "send":
        break;
      default:
        if (NOT_SIMULATED.has(cmd)) {
          return modeOutput(`(CyberLab) la commande « ${cmd} » du client ftp n'est pas simulée : tape « help » pour voir celles qui le sont.\n`);
        }
        return modeOutput(`?Invalid command\n`);
    }
    if (c.closed) return modeOutput("Not connected.\n");
    if (!c.identity) return modeOutput("530 Please login with USER and PASS.\n");
    switch (cmd) {
      case "ls":
      case "dir":
        return list(args, session);
      case "pwd":
        return modeOutput(`Remote directory: ${c.cwd}\n`);
      case "cd": {
        if (args.length !== 1) return modeOutput("usage: cd remote-directory\n");
        const next = ftpChdir(c.target, c.identity, c.cwd, args[0]);
        if (next === null) return modeOutput("550 Failed to change directory.\n");
        c.cwd = next;
        return modeOutput("250 Directory successfully changed.\n");
      }
      case "get":
      case "recv":
        return get(args, session);
      default:
        return put(args, session);
    }
  }

  return {
    get masked() {
      return stage === "password";
    },
    prompt: () => (stage === "name" ? namePrompt() : stage === "password" ? "Password: " : "ftp> "),
    handle(line, session) {
      if (stage === "name") {
        const user = line.trim() === "" ? c.localUser : line.trim();
        return sendUser(user);
      }
      if (stage === "password") return sendPassword(session, line);
      return command(line, session);
    },
    // Ctrl+C pendant la connexion lancée par `ftp <hôte>` : ftp se termine. Pendant une connexion lancée
    // par `user` : retour à `ftp>`. Au prompt `ftp>` : rien (on quitte avec bye).
    onInterrupt() {
      if (stage !== "cmd") {
        stage = "cmd";
        c.pending = undefined;
        // Connexion en cours depuis la ligne de commande : ftp se termine (P5-R10).
        if (initialLogin) {
          owner.popMode();
          return modeOutput();
        }
      }
      return modeOutput();
    },
  };
}

const ftp: Command = {
  name: "ftp",
  summary: "Se connecte à un serveur FTP pour lister et télécharger des fichiers.",
  manual: [
    "ftp <hôte> [port]",
    "",
    "À quoi ça sert : transférer des fichiers avec un serveur FTP. Les mots de passe y circulent en clair,",
    "et certains serveurs acceptent les connexions « anonymes » : compte anonymous (ou ftp), avec",
    "n'importe quel mot de passe. C'est une configuration à surveiller sur un serveur réel.",
    "",
    "Après la connexion, ftp te pose des questions : « Name » (ton nom d'utilisateur ; Entrée pour",
    "garder le tien) puis « Password: » (rien ne s'affiche pendant que tu le tapes). L'invite devient",
    "« ftp> » ; Ctrl+C pendant cette connexion initiale quitte ftp (retour à ton terminal) ; après « user », il ramène à « ftp> ». « bye » ferme ftp.",
    "",
    "Commandes disponibles à l'invite ftp> :",
    "  ls [-a] [dossier]   liste le dossier distant (dir est identique)",
    "  cd <dossier>        change de dossier distant",
    "  pwd                 affiche le dossier distant",
    "  get <fichier> [nom] télécharge le fichier dans ton dossier actuel (là où tu as lancé ftp)",
    "  put <fichier>       envoie un fichier (les serveurs de CyberLab refusent l'écriture)",
    "  user [nom]          retente une connexion après un échec",
    "  binary | ascii      mode de transfert",
    "  help                liste des commandes",
    "  bye | quit | exit   ferme la connexion et revient à ton terminal",
    "",
    "Exemple : ftp 10.10.0.10   puis   anonymous   puis (n'importe quel mot de passe)   puis   ls",
    "Les autres options et commandes du client ne sont pas simulées.",
  ].join("\n"),
  run(ctx) {
    const { session, host, world } = ctx;
    const args = ctx.argv.slice(1);
    const positional: string[] = [];
    for (const a of args) {
      if (a.startsWith("-") && a.length > 1) return unsupportedOption("ftp", a);
      positional.push(a);
    }
    if (positional.length === 0) return fail(USAGE);
    if (positional.length > 2) return fail(USAGE);
    let port = 21;
    if (positional[1] !== undefined) {
      const n = /^\d{1,5}$/.test(positional[1]) ? Number(positional[1]) : 0;
      if (n < 1 || n > 65535) return fail(`ftp: ${positional[1]}: bad port number -- 0`);
      port = n;
    }
    if (!ctx.interactive) {
      return fail(aloneOnLine("ftp", "ftp 10.10.0.10"));
    }
    const label = positional[0];
    const conn = connect(world, label, port);
    if (!conn.ok) {
      if (conn.error === "unresolved") return fail(`ftp: ${label}: Name or service not known`);
      return fail(`ftp: connect: ${conn.error === "unreachable" ? "No route to host" : "Connection refused"}`);
    }
    if (conn.service.name !== "ftp") {
      return {
        stdout: `Connected to ${label}.\n`,
        stderr: "(CyberLab) ce service ne répond pas comme un serveur FTP : connexion fermée.",
        exitCode: 1,
      };
    }
    const client: Client = { target: conn.host, origin: host, label, localUser: session.user, cwd: "/", closed: false };
    session.pushMode(ftpMode(client, session));
    return { stdout: lines(`Connected to ${label}.`, ftpBanner(conn.service)), exitCode: 0 };
  },
};

export const ftpCommands: Command[] = [ftp];
