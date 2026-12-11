/**
 * Arbre syntaxique d'une ligne (ou d'un script) du shell simulé.
 *
 * Les mots gardent leurs segments tels qu'ils ont été tapés (guillemets, `$var`, `$(…)`…) : l'expansion
 * (variables, substitutions, motifs, découpage en mots) en a besoin pour savoir ce qui était protégé.
 */

/** `$nom`, `${nom}`, `$1`, `$?`… (`name` : texte entre `${` et `}` quand `braced`). */
export interface ParamSegment {
  kind: "param";
  name: string;
  braced: boolean;
}

/** `$(…)` ou `` `…` `` : `source` est le texte de la commande, non analysé. */
export interface SubstSegment {
  kind: "subst";
  source: string;
  backtick: boolean;
}

/** Texte entre guillemets doubles : littéral, ou développement de paramètre ou de commande. */
export type DoubleQuotedPart = { kind: "literal"; text: string } | ParamSegment | SubstSegment;

export type WordSegment =
  /** Texte hors guillemets (soumis plus tard au tilde, aux accolades, au découpage et aux motifs). */
  | { kind: "literal"; text: string }
  /** Caractère protégé par `\` hors guillemets (jamais développé). */
  | { kind: "escaped"; text: string }
  /** `'…'` : rien n'est développé. */
  | { kind: "single"; text: string }
  /** `"…"`. */
  | { kind: "double"; parts: DoubleQuotedPart[] }
  | ParamSegment
  | SubstSegment;

export interface Word {
  /** Texte source du mot, tel que tapé. */
  raw: string;
  segments: WordSegment[];
}

export interface Redirect {
  /** `&` : sortie standard et erreurs (`&>`, `&>>`). */
  fd: 0 | 1 | 2 | "&";
  op: ">" | ">>" | "<" | ">&";
  target: Word;
}

/** `for NAME in WORDS; do LIST; done` (Task 2) : `items` absent = `"$@"`. */
export interface ForLoop {
  kind: "for";
  /** Ligne du script où commence la boucle (messages `./x.sh: line N: …`). */
  line?: number;
  name: string;
  items: Word[] | null;
  body: Script;
  redirects: Redirect[];
}

export type SimpleCommand =
  | {
      kind: "simple";
      /** Ligne du script où commence la commande (messages `./x.sh: line N: …`). */
      line?: number;
      /** `NOM=valeur` en tête de commande. */
      assignments: Word[];
      words: Word[];
      redirects: Redirect[];
    }
  | ForLoop;

export interface Pipeline {
  commands: SimpleCommand[];
}

export interface Script {
  kind: "list";
  /** `op` : opérateur qui précède la ligne de tube (`null` pour la première ; un retour à la ligne vaut `;`). */
  items: { op: ";" | "&&" | "||" | null; pipeline: Pipeline }[];
}

/** Nom de variable valide (`NOM`, `_x1`). */
export function isName(s: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(s);
}

/** Vrai si le mot contient un développement (`$…`, `` `…` ``). */
export function hasExpansion(word: Word): boolean {
  return word.segments.some(
    (s) => s.kind === "param" || s.kind === "subst" || (s.kind === "double" && s.parts.some((p) => p.kind !== "literal")),
  );
}

/** Texte du mot après suppression des guillemets, ou `null` s'il contient un développement. */
export function literalText(word: Word): string | null {
  let text = "";
  for (const s of word.segments) {
    if (s.kind === "param" || s.kind === "subst") return null;
    if (s.kind === "double") {
      for (const p of s.parts) {
        if (p.kind !== "literal") return null;
        text += p.text;
      }
    } else {
      text += s.text;
    }
  }
  return text;
}
