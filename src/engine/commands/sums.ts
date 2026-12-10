import { VfsError, vfsMessage } from "../world/vfs";
import { lines } from "./fileutil";
import { parseOptions } from "./fs";
import { checkBudget } from "./limits";
import { digest, type HashName } from "./hash";
import { chargeText, readFile, readInputs, splitLines, textResult, textWorkNotice } from "./textio";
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
  const out: string[] = [];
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
        if (!status) out.push(`${name}: FAILED open or read`);
        unreadable++;
        continue;
      }
      if (!chargeText(ctx, content.length)) {
        errors.push(textWorkNotice(tool));
        return { stdout: status ? "" : out.map((l) => l + "\n").join(""), stderr: errors.join("\n"), exitCode: 1 };
      }
      const ok = digest(algo, content) === expected;
      if (!ok) mismatched++;
      if (!status && (!ok || !quiet)) out.push(`${name}: ${ok ? "OK" : "FAILED"}`);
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
  return { stdout: out.map((l) => l + "\n").join(""), stderr: errors.join("\n"), exitCode: failed ? 1 : 0 };
}

function sumCommand(algo: HashName): Command {
  const tool = `${algo}sum`;
  const example = algo === "sha256" ? "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad" : algo === "md5" ? "900150983cd24fb0d6963f7d28e17f72" : "a9993e364706816aba3e25717850c26c9cd0d89d";
  return {
    name: tool,
    summary: `Calcule ou vérifie l'empreinte ${LABEL[algo]} d'un fichier.`,
    manual: lines([
      `${tool} [fichier...]        ${tool} -c liste.${algo}`,
      "",
      `À quoi ça sert : calculer l'empreinte (condensé) ${LABEL[algo]} d'un fichier. Un seul octet changé`,
      "donne une empreinte complètement différente : on s'en sert pour vérifier qu'un fichier n'a pas",
      "été modifié (intégrité), par exemple après un téléchargement.",
      "",
      `Exemple : echo -n abc | ${tool}`,
      `          ${example}  -`,
      "",
      "Options :",
      `  -c LISTE  vérifie les fichiers d'une liste « empreinte  nom » (comme celle que ${tool} affiche)`,
      `            Exemple : ${tool} *.tar.gz > empreintes.txt   puis plus tard   ${tool} -c empreintes.txt`,
      "            chaque fichier donne « OK » ou « FAILED »",
      "  --quiet   avec -c, n'affiche que les échecs ; --status : rien, seulement le code de retour",
      "",
      algo === "sha256" ? "SHA-256 est l'empreinte recommandée aujourd'hui." : `Attention : ${LABEL[algo]} est cassé (on sait fabriquer des collisions) : préfère sha256sum.`,
    ]),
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
      let stdout = "";
      for (const inp of read.inputs) {
        checkBudget(ctx);
        stdout += `${digest(algo, inp.content)} ${mark}${inp.name}\n`;
      }
      return textResult(stdout, read.errors);
    },
  };
}

export const sumCommands: Command[] = [sumCommand("md5"), sumCommand("sha1"), sumCommand("sha256")];
