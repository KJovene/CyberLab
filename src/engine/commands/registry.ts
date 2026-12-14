import { awkCommands } from "./awk/command";
import { bashCommands } from "./bash";
import { builtinCommands } from "./builtins";
import { copyCommands } from "./copy";
import { dateCommands } from "./date";
import { diffCommands } from "./diff";
import { fileInfoCommands } from "./fileinfo";
import { fileCommands } from "./files";
import { fileTypeCommands } from "./filetype";
import { findCommands } from "./find";
import { fsCommands } from "./fs";
import { gameCommands } from "./game";
import { helpCommands, isShellBuiltin } from "./help";
import { renderBuiltinHelp, renderShortHelp } from "./manpage";
import { curlCommands } from "./net/curl";
import { ftpCommands } from "./net/ftp";
import { ncCommands } from "./net/nc";
import { nmapCommands } from "./net/nmap";
import { pingCommands } from "./net/ping";
import { permCommands } from "./perm";
import { sshCommands } from "./net/ssh";
import { scriptCommands } from "./script";
import { sedCommands } from "./sed";
import { sumCommands } from "./sums";
import { sysnetCommands } from "./sysnet";
import { systemCommands } from "./system";
import { textCommands } from "./text";
import { textUtilCommands } from "./textutils";
import { xargsCommands } from "./xargs";
import type { Command } from "./types";

/**
 * Commandes dont le premier argument est une donnée, jamais une option : `echo --help` affiche « --help »,
 * `test --help` vérifie une chaîne non vide (comme bash).
 */
export const NO_HELP_OPTION = new Set(["echo", "test", "[", "true", "false", ":"]);

export class CommandRegistry {
  private commands = new Map<string, Command>();

  /** Enregistre `c` ; `c --help` (premier argument) affiche son aide courte sans lancer la commande. */
  register(c: Command): void {
    this.commands.set(c.name, {
      ...c,
      run: (ctx) => {
        if (ctx.argv[1] !== "--help" || NO_HELP_OPTION.has(c.name)) return c.run(ctx);
        // Commande interne : l'aide de `help nom`, comme bash ; programme : son synopsis.
        const render = isShellBuiltin(this, c.name) ? renderBuiltinHelp : renderShortHelp;
        return { stdout: render(c.name, c.summary, c.manual), exitCode: 0 };
      },
    });
  }

  get(name: string): Command | undefined {
    return this.commands.get(name);
  }

  names(): string[] {
    return [...this.commands.keys()].sort();
  }
}

export function createDefaultRegistry(): CommandRegistry {
  const registry = new CommandRegistry();
  for (const c of [
    ...fsCommands,
    ...fileCommands,
    ...copyCommands,
    ...findCommands,
    ...xargsCommands,
    ...fileTypeCommands,
    ...fileInfoCommands,
    ...textCommands,
    ...textUtilCommands,
    ...sedCommands,
    ...awkCommands,
    ...diffCommands,
    ...sumCommands,
    ...dateCommands,
    ...permCommands,
    ...helpCommands,
    ...pingCommands,
    ...nmapCommands,
    ...curlCommands,
    ...sshCommands,
    ...ncCommands,
    ...ftpCommands,
    ...systemCommands,
    ...sysnetCommands,
    ...scriptCommands,
    ...gameCommands,
    ...builtinCommands,
    ...bashCommands,
  ]) {
    registry.register(c);
  }
  return registry;
}
