/**
 * Pages de manuel en français (`man`, `cmd --help`, `help <commande interne>`) : une structure commune
 * à toutes les commandes, mise en page à l'affichage (repliée pour tenir sur un téléphone).
 */

export interface ManPage {
  /** Formes d'appel, une par ligne, chacune commençant par le nom de la commande. */
  synopsis: string[];
  /** Paragraphes de description, en français simple (tutoiement). */
  description: string[];
  /** Options prises en charge, et seulement elles : [forme, explication]. */
  options?: [string, string][];
  /** Exemples réalistes, exécutables dans CyberLab : [ligne de commande, ce qu'elle fait]. */
  examples: [string, string][];
  /** Options ou formes notables que CyberLab ne simule pas (suite de « Non simulé dans CyberLab : »). */
  notSimulated?: string;
  /** Pages voisines. */
  seeAlso?: string[];
}

/** Largeur maximale d'une ligne de `man` (lisible sur un téléphone). */
export const MAN_WIDTH = 70;
const INDENT = "    ";
const SUB_INDENT = "        ";

/**
 * Ponctuation fermante (« : », « ; », « ! », « ? », « » », « . », « , », « ) »…) : jamais en début de
 * ligne, elle reste avec le mot d'avant.
 */
const CLOSING = /^[»:;!?.,)\]]/;

/** Mots de `text`, la ponctuation française (« : ; ! ? » et guillemets) collée à son mot voisin. */
function words(text: string): string[] {
  const out: string[] = [];
  let pendingQuote = false;
  for (const w of text.split(/\s+/).filter((x) => x !== "")) {
    if (CLOSING.test(w) && out.length > 0) out[out.length - 1] += ` ${w}`;
    else if (pendingQuote) out[out.length - 1] += ` ${w}`;
    else out.push(w);
    pendingQuote = w === "«";
  }
  return out;
}

/** Replie `text` en lignes de `width` colonnes au plus, préfixées par `first` puis par `rest`. */
export function wrap(text: string, first: string, rest = first, width = MAN_WIDTH): string[] {
  const out: string[] = [];
  let line = first;
  let empty = true;
  for (const word of words(text)) {
    if (!empty && line.length + 1 + word.length > width) {
      out.push(line);
      line = rest + word;
    } else {
      line += (empty ? "" : " ") + word;
    }
    empty = false;
  }
  out.push(line);
  return out;
}

/** Forme d'option assez courte pour précéder son explication sur la même ligne. */
const INLINE_FORM = 6;

/**
 * Options : forme courte sur la même ligne que son explication (colonne commune à la page), forme
 * longue seule sur sa ligne, explication en dessous.
 */
function optionLines(options: [string, string][]): string[] {
  const tag = Math.max(2, ...options.map(([f]) => f.length).filter((n) => n <= INLINE_FORM)) + 2;
  const hanging = INDENT + " ".repeat(tag);
  return options.flatMap(([form, text]) =>
    form.length <= INLINE_FORM ? wrap(text, `${INDENT}${form.padEnd(tag)}`, hanging) : [`${INDENT}${form}`, ...wrap(text, hanging)],
  );
}

/** Page complète, telle que `man` l'affiche. */
export function renderManPage(name: string, summary: string, page: ManPage): string {
  const out: string[] = ["NOM", ...wrap(`${name} - ${summary}`, INDENT, INDENT + "  "), "", "SYNOPSIS"];
  for (const s of page.synopsis) out.push(...wrap(s, INDENT, INDENT + "  "));
  out.push("", "DESCRIPTION");
  page.description.forEach((p, k) => {
    if (k > 0) out.push("");
    out.push(...wrap(p, INDENT));
  });
  const notSimulated = page.notSimulated ? wrap(`Non simulé dans CyberLab : ${page.notSimulated}`, INDENT) : [];
  if (page.options && page.options.length > 0) {
    out.push("", "OPTIONS", ...optionLines(page.options));
  }
  if (notSimulated.length > 0) out.push("", ...notSimulated);
  out.push("", "EXEMPLES");
  page.examples.forEach(([line, text], k) => {
    if (k > 0) out.push("");
    out.push(`${INDENT}${line}`, ...wrap(text, SUB_INDENT));
  });
  if (page.seeAlso && page.seeAlso.length > 0) out.push("", "VOIR AUSSI", ...wrap(page.seeAlso.join(", "), INDENT));
  return out.join("\n") + "\n";
}

/** Aide courte de `cmd --help` : le synopsis, le résumé et le renvoi vers `man`. */
export function renderShortHelp(name: string, summary: string, page: ManPage): string {
  const out = ["Utilisation :"];
  for (const s of page.synopsis) out.push(...wrap(s, "  ", "    "));
  out.push(...wrap(summary, ""), `Tape « man ${name} » pour la page complète (options et exemples).`);
  return out.join("\n") + "\n";
}

/** Aide d'une commande interne, à la manière de `help` de bash : synopsis, résumé, premier paragraphe. */
export function renderBuiltinHelp(name: string, summary: string, page: ManPage): string {
  const out = wrap(`${name}: ${page.synopsis.join(" | ")}`, "", INDENT);
  out.push(...wrap(summary, INDENT), "");
  if (page.description[0]) out.push(...wrap(page.description[0], INDENT), "");
  out.push(`${INDENT}Tape « man ${name} » pour la page complète.`);
  return out.join("\n") + "\n";
}

/**
 * Options longues prises en charge (`--include=`, `--max-depth=`…) : celles que cite la section OPTIONS,
 * en forme (`--complement`) ou en équivalent (« aussi --max-depth=n »). Jamais « Non simulé ».
 */
export function longOptions(page: ManPage): string[] {
  const out = new Set<string>();
  for (const [form, text] of page.options ?? []) {
    for (const m of `${form} ${text}`.matchAll(/--[a-z][a-z0-9-]*=?/g)) out.add(m[0]);
  }
  return [...out];
}
