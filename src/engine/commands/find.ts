import { checkBudget, MAX_OUTPUT, spendWork, workNotice } from "./limits";
import { canExec, canRead } from "../world/perm";
import { VfsError, vfsMessage, type NodeInfo } from "../world/vfs";
import { joinShown } from "./fileutil";
import { addError, evaluate, flush, FindError, parseExpression, type Expr, type Parsed, type Run, type Visit } from "./findExpr";
import { q } from "./fs";
import type { Command } from "./types";

/**
 * `find` de GNU findutils : parcours en profondeur (noms triés, liens non suivis) et expression
 * (`findExpr.ts`). Un dossier illisible n'est pas parcouru ; lisible mais sans droit de traversée, ses
 * noms sont lus et chacun est signalé (« Permission denied », code 1). Chaque nœud visité et chaque
 * commande lancée dépensent le travail de la ligne (`spendWork`).
 */

/** Parcours d'un point de départ : pré-ordre, ou post-ordre avec `-depth`/`-delete`, sans récursion. */
function walk(run: Run, start: Visit, parsed: Parsed, expr: Expr): void {
  const { ctx } = run;
  const vfs = ctx.host.vfs;
  const cred = ctx.session.cred;
  type Item = Visit & { post: boolean };
  const stack: Item[] = [{ ...start, post: false }];
  const visit = (v: Visit) => {
    run.prune = false;
    if (v.depth >= parsed.mindepth) evaluate(expr, v);
  };
  let steps = 0;
  while (stack.length > 0 && !run.stopped) {
    if (!spendWork(ctx)) {
      run.stopped = true;
      break;
    }
    if (++steps % 32 === 0) checkBudget(ctx);
    const item = stack.pop()!;
    if (item.post) {
      visit(item);
      continue;
    }
    let descend = item.info.kind === "dir" && item.depth < parsed.maxdepth;
    if (!parsed.depthFirst) {
      visit(item);
      if (run.prune) descend = false;
    }
    if (!descend) {
      if (parsed.depthFirst) visit(item);
      continue;
    }
    if (parsed.depthFirst) stack.push({ ...item, post: true });
    if (!canRead(item.info, cred)) {
      addError(run, `find: ${q(item.shown)}: Permission denied`);
      run.status = 1;
      continue;
    }
    let names: string[];
    try {
      names = vfs.list(item.abs, cred);
    } catch (e) {
      if (!(e instanceof VfsError)) throw e;
      addError(run, `find: ${q(item.shown)}: ${vfsMessage(e.code)}`);
      run.status = 1;
      continue;
    }
    // Lisible mais sans droit de traversée : les noms sont lus, aucun ne peut être examiné.
    const searchable = canExec(item.info, cred);
    const children: Item[] = [];
    for (const name of names) {
      const abs = item.abs === "/" ? `/${name}` : `${item.abs}/${name}`;
      const shown = joinShown(item.shown, name);
      try {
        if (!searchable) throw new VfsError("EACCES", abs);
        children.push({ abs, shown, depth: item.depth + 1, info: vfs.inspect(abs, { cred, follow: false }), post: false });
      } catch (e) {
        if (!(e instanceof VfsError)) throw e;
        addError(run, `find: ${q(shown)}: ${vfsMessage(e.code)}`);
        run.status = 1;
      }
    }
    for (let k = children.length - 1; k >= 0; k--) stack.push(children[k]);
  }
}

const find: Command = {
  name: "find",
  summary: "Cherche des fichiers dans une arborescence (nom, type, droits, taille, date…).",
  manual: {
    synopsis: ["find [chemin...] [expression]"],
    description: [
      "find parcourt des dossiers et liste les fichiers qui vérifient des critères (nom, type, propriétaire, droits, taille, date). Sans chemin, il part du dossier courant ; sans action, il affiche les chemins trouvés.",
      "Les critères se suivent (et implicite) ; ! inverse, -o veut dire ou, \\( … \\) regroupe. Mets les motifs entre apostrophes (-name '*.conf') pour que le shell ne les développe pas.",
      "Un dossier que tu ne peux pas lire donne « Permission denied » et n'est pas parcouru : ajoute 2>/dev/null pour masquer ces messages.",
    ],
    options: [
      ["-name motif", "nom du fichier ; -iname sans tenir compte de la casse."],
      ["-path motif", "chemin complet ; -ipath sans tenir compte de la casse."],
      ["-type f|d|l", "fichier, dossier ou lien symbolique."],
      ["-user nom", "propriétaire ; -group nom : groupe."],
      ["-perm mode", "droits exacts ; -perm -4000 : au moins ces bits (setuid) ; -perm /6000 : l'un d'eux."],
      ["-size n[ckMG]", "taille (+n : plus de, -n : moins de) ; sans unité, en blocs de 512 octets."],
      ["-mtime n", "modifié il y a n jours (-1 : moins d'un jour, +7 : plus de 7) ; -mmin n : en minutes."],
      ["-newer fichier", "modifié après ce fichier."],
      ["-empty", "fichier ou dossier vide."],
      ["-maxdepth n", "ne descend pas plus de n niveaux ; -mindepth n : ignore les n premiers."],
      ["-print", "affiche le chemin (action par défaut)."],
      ["-exec cmd {} \\;", "lance cmd pour chaque fichier ({} est remplacé par le chemin)."],
      ["-exec cmd {} +", "lance cmd une seule fois avec beaucoup de fichiers."],
      ["-delete", "supprime ce qui est trouvé."],
      ["-prune", "ne descend pas dans ce dossier."],
    ],
    notSimulated: "-regex, -printf, -ls, -fprint, -execdir, -ok, -print0.",
    examples: [
      ["find / -name '*.conf' 2>/dev/null", "les fichiers .conf, sans les erreurs d'accès."],
      ["find / -perm -4000 -type f 2>/dev/null", "les programmes setuid, une piste classique d'escalade de privilèges."],
      ["find /home -user recrue -type f 2>/dev/null", "les fichiers qui t'appartiennent sous /home."],
      ["find /var/log -name '*.log' -exec grep -l Failed {} +", "les journaux qui contiennent « Failed »."],
    ],
    seeAlso: ["ls", "xargs", "grep", "stat"],
  },
  run(ctx) {
    const { session, host } = ctx;
    const args = ctx.argv.slice(1);
    let k = 0;
    while (k < args.length && /^-[HLPDO]/.test(args[k])) {
      if (args[k] !== "-P") {
        return { stdout: "", stderr: `find: (CyberLab) l'option ${q(args[k])} n'est pas simulée (find ne suit pas les liens).`, exitCode: 1 };
      }
      k++;
    }
    const paths: string[] = [];
    while (k < args.length && !(args[k].startsWith("-") && args[k].length > 1) && !["(", "!", ")", ","].includes(args[k])) paths.push(args[k++]);
    if (paths.length === 0) paths.push(".");

    const run: Run = { ctx, out: "", errors: [], errSize: 0, status: 0, prune: false, stopped: false, batches: [] };
    let parsed: Parsed;
    try {
      parsed = parseExpression(args.slice(k), run);
    } catch (e) {
      if (!(e instanceof FindError)) throw e;
      return { stdout: "", stderr: e.message, exitCode: 1 };
    }
    run.errors.push(...parsed.warnings);
    const print: Expr = {
      op: "test",
      test: (v) => {
        if (run.out.length <= MAX_OUTPUT) run.out += `${v.shown}\n`;
        return true;
      },
    };
    const expr: Expr = parsed.expr === null ? print : parsed.hasAction ? parsed.expr : { op: "and", l: parsed.expr, r: print };
    const vfs = host.vfs;
    for (const start of paths) {
      if (run.stopped) break;
      checkBudget(ctx);
      const abs = vfs.resolve(session.cwd, start, session.home);
      let info: NodeInfo;
      try {
        if (start === "") throw new VfsError("ENOENT", start);
        vfs.checkSlash(start, abs, session.cred);
        info = vfs.inspect(abs, { cred: session.cred, follow: start.endsWith("/") });
      } catch (e) {
        if (!(e instanceof VfsError)) throw e;
        addError(run, `find: ${q(start)}: ${vfsMessage(e.code)}`);
        run.status = 1;
        continue;
      }
      walk(run, { abs, shown: start, depth: 0, info }, parsed, expr);
    }
    for (const batch of run.batches) if (!run.stopped) flush(run, batch);
    if (run.stopped) {
      run.errors.push(workNotice("find"));
      run.status = 1;
    }
    return { stdout: run.out, stderr: run.errors.join("\n"), exitCode: run.status };
  },
};

export const findCommands: Command[] = [find];
