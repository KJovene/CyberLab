import { awkCommands } from "./awk/command";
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
import { helpCommands } from "./help";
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

export class CommandRegistry {
  private commands = new Map<string, Command>();

  register(c: Command): void {
    this.commands.set(c.name, c);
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
  ]) {
    registry.register(c);
  }
  return registry;
}
