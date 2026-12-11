import { VfsError, vfsMessage } from "../world/vfs";
import { parseOptions } from "./fs";
import { checkBudget } from "./limits";
import { digest, type HashName } from "./hash";
import { chargeText, readFile, readInputs, splitLines, TextOutput, textWorkNotice } from "./textio";
import type { Command, CommandContext, CommandResult } from "./types";

/**
 * `md5sum`, `sha1sum`, `sha256sum` de GNU coreutils : vrais condensés (`hash.ts`) des octets UTF-8 des
 * fichiers, lus avec l'identité du shell ; `-c` vérifie une liste (`f: OK`, `f: FAILED`, avertissements
 * finaux de GNU). Chaque fichier lu émet `file_read`.
 */

const LABEL: Record<HashName, string> = { md5: "MD5", sha1: "SHA1", sha256: "SHA256" };
const HEX_LENGTH: Record<HashName, number> = { md5: 32, sha1: 40, sha256: 64 };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** `-c` : vérifie chaque ligne `condensé  nom` (ou `ALGO (nom) = condensé`) des listes données. */
function check(tool: string, algo: HashName, ctx: CommandContext, files: string[], quiet: boolean, status: boolean): CommandResult {
  const read = readInputs(tool, ctx, files);
  if ("exitCode" in read) return read;
  const out = new TextOutput(ctx, tool);
  const errors = [...read.errors];
  let failed = read.failed;
  const hexLen = HEX_LENGTH[algo];
  const gnu = new RegExp(`^\\\\?([0-9a-fA-F]{${hexLen}}) [ *](.+)$`);
  const bsd = new RegExp(`^${LABEL[algo]} \\((.+)\\) = ([0-9a-fA-F]{${hexLen}})$`);
  for (const list of read.inputs) {
    let improper = 0;
    let unreadable = 0;
    let mismatched = 0;
    let valid = 0;
    const listName = list.stdin ? "standard input" : list.name;
    for (const line of splitLines(list.content)) {
      checkBudget(ctx);
      const g = gnu.exec(line);
      const b = g ? null : bsd.exec(line);
      if (!g && !b) {
        improper++;
        continue;
      }
      valid++;
      const expected = (g ? g[1] : b![2]).toLowerCase();
      const name = g ? g[2] : b![1];
      let content: string;
      try {
        content = name === "-" ? ctx.stdin : readFile(ctx, name).content;
      } catch (e) {
        if (!(e instanceof VfsError)) throw e;
        errors.push(`${tool}: ${name}: ${vfsMessage(e.code)}`);
        if (!status) out.add(`${name}: FAILED open or read\n`);
        unreadable++;
        continue;
      }
      if (!chargeText(ctx, content.length)) {
        errors.push(textWorkNotice(tool));
        return { stdout: out.text(), stderr: errors.join("\n"), exitCode: 1 };
      }
      const ok = digest(algo, content) === expected;
      if (!ok) mismatched++;
      if (!status && (!ok || !quiet)) out.add(`${name}: ${ok ? "OK" : "FAILED"}\n`);
      if (out.stopped) return out.result(errors, 1);
    }
    if (valid === 0) {
      errors.push(`${tool}: ${listName}: no properly formatted ${LABEL[algo]} checksum lines found`);
      failed = true;
      continue;
    }
    if (!status) {
      if (improper > 0) errors.push(`${tool}: WARNING: ${plural(improper, "line is", "lines are")} improperly formatted`);
      if (unreadable > 0) errors.push(`${tool}: WARNING: ${plural(unreadable, "listed file", "listed files")} could not be read`);
      if (mismatched > 0) errors.push(`${tool}: WARNING: ${plural(mismatched, "computed checksum", "computed checksums")} did NOT match`);
    }
    if (unreadable > 0 || mismatched > 0) failed = true;
  }
  return out.result(errors, failed ? 1 : 0);
}

function sumCommand(algo: HashName): Command {
  const tool = `${algo}sum`;
  const example = algo === "sha256" ? "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad" : algo === "md5" ? "900150983cd24fb0d6963f7d28e17f72" : "a9993e364706816aba3e25717850c26c9cd0d89d";
  return {
    name: tool,
    summary: `Calcule ou vérifie l'empreinte ${LABEL[algo]} d'un fichier.`,
    manual: {
      synopsis: [`${tool} [fichier...]`, `${tool} -c [--quiet|--status] liste`],
      description: [
        `${tool} calcule l'empreinte (le condensé) ${LABEL[algo]} d'un fichier. Un seul octet changé donne une empreinte complètement différente : on s'en sert pour vérifier qu'un fichier n'a pas été modifié (intégrité), par exemple après un téléchargement. Sans fichier, ${tool} lit ce qu'on lui envoie par un tube.`,
        `Par exemple, echo -n abc | ${tool} affiche ${example}  -`,
        algo === "sha256"
          ? "SHA-256 est l'empreinte recommandée aujourd'hui."
          : `Attention : ${LABEL[algo]} est cassé (on sait fabriquer des collisions) : préfère sha256sum.`,
      ],
      options: [
        ["-c liste", `vérifie les fichiers d'une liste « empreinte  nom », comme celle que ${tool} affiche : chaque fichier donne OK ou FAILED (aussi --check).`],
        ["--quiet", "avec -c, n'affiche que les échecs."],
        ["--status", "avec -c, n'affiche rien : seulement le code de retour."],
      ],
      notSimulated: "--tag, -z, --strict, --ignore-missing.",
      examples: [
        [`${tool} /etc/passwd`, "l'empreinte du fichier des comptes."],
        [`${tool} /etc/passwd > empreintes.txt`, "garde l'empreinte de référence…"],
        [`${tool} -c empreintes.txt`, "… et vérifie plus tard que rien n'a changé."],
      ],
      seeAlso: [...["md5sum", "sha1sum", "sha256sum"].filter((n) => n !== tool), "diff"],
    },
    run(ctx) {
      const o = parseOptions(tool, ctx.argv.slice(1), {
        flags: "cbt",
        long: { "--check": "c", "--binary": "b", "--text": "t", "--quiet": "Q", "--status": "S" },
      });
      if ("exitCode" in o) return o;
      if (o.flags.has("c")) return check(tool, algo, ctx, o.operands, o.flags.has("Q"), o.flags.has("S"));
      if (o.flags.has("Q") || o.flags.has("S")) {
        return { stdout: "", stderr: `${tool}: the --${o.flags.has("Q") ? "quiet" : "status"} option is meaningful only when verifying checksums\nTry '${tool} --help' for more information.`, exitCode: 1 };
      }
      const mark = o.flags.has("b") ? "*" : " ";
      const read = readInputs(tool, ctx, o.operands);
      if ("exitCode" in read) return read;
      const out = new TextOutput(ctx, tool);
      for (const inp of read.inputs) {
        checkBudget(ctx);
        if (!out.add(`${digest(algo, inp.content)} ${mark}${inp.name}\n`)) break;
      }
      return out.result(read.errors);
    },
  };
}

export const sumCommands: Command[] = [sumCommand("md5"), sumCommand("sha1"), sumCommand("sha256")];
