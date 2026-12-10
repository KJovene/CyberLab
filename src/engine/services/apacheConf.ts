/**
 * Lecture simplifiée de la configuration d'Apache 2.4 (fichiers relus à chaque requête par le service
 * HTTP) : sections `<Directory>` et `<Location>`, directives `Options` (Indexes), `Require all
 * denied|granted`, `Deny from all` et `Header`. Les sections `<VirtualHost>`, `<IfModule>`… sont
 * transparentes ; les autres sections (`<Files>`, `<DirectoryMatch>`…) et les directives inconnues sont
 * ignorées, comme les directives invalides de sshd (P5-R9) : la configuration ne bloque jamais le service.
 */

export interface ApacheDirective {
  name: string;
  args: string[];
}

interface Section {
  kind: "directory" | "location";
  path: string;
  directives: ApacheDirective[];
}

export interface ApacheConfig {
  /** Directives hors de toute section (serveur, hôte virtuel). */
  global: ApacheDirective[];
  sections: Section[];
}

export interface HeaderRule {
  always: boolean;
  action: "set" | "append" | "add" | "merge" | "setifempty" | "unset";
  name: string;
  value: string;
}

/** Règles applicables à une requête. */
export interface ApacheAccess {
  /** `Options Indexes` : liste du dossier sans page d'index. */
  indexes: boolean;
  /** `Require all denied` (ou `Deny from all`) : 403. */
  denied: boolean;
  headers: HeaderRule[];
}

const TRANSPARENT = new Set(["virtualhost", "ifmodule", "ifdefine", "ifversion"]);

/** Découpe une ligne en mots ; guillemets doubles ou simples, `\"` échappé. */
function tokenize(line: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < line.length) {
    const c = line[i];
    if (c === " " || c === "\t") {
      i++;
      continue;
    }
    if (c === '"' || c === "'") {
      let word = "";
      i++;
      while (i < line.length && line[i] !== c) {
        if (line[i] === "\\" && i + 1 < line.length) i++;
        word += line[i++];
      }
      i++;
      out.push(word);
      continue;
    }
    let word = "";
    while (i < line.length && line[i] !== " " && line[i] !== "\t") word += line[i++];
    out.push(word);
  }
  return out;
}

/** Lignes logiques : continuations `\` en fin de ligne jointes, commentaires et lignes vides retirés. */
function logicalLines(text: string): string[] {
  const out: string[] = [];
  let pending = "";
  for (const raw of text.split(/\r?\n/)) {
    if (raw.endsWith("\\")) {
      pending += raw.slice(0, -1) + " ";
      continue;
    }
    const line = (pending + raw).trim();
    pending = "";
    if (line !== "" && !line.startsWith("#")) out.push(line);
  }
  if (pending.trim() !== "" && !pending.trim().startsWith("#")) out.push(pending.trim());
  return out;
}

/** `/var/www/html/` → `/var/www/html` ; `null` pour un chemin à motif (`*`, `?`, `~`). */
function normalizePath(p: string | undefined): string | null {
  if (p === undefined || p === "" || /[*?[]/.test(p) || p === "~") return null;
  const clean = ("/" + p.split("/").filter(Boolean).join("/"));
  return p.startsWith("/") ? clean : null;
}

export function parseApacheConfig(text: string): ApacheConfig {
  const config: ApacheConfig = { global: [], sections: [] };
  // Pile des sections ouvertes (`<Directory>`/`<Location>`, transparente, ou ignorée avec son contenu).
  const stack: (Section | "transparent" | "skip")[] = [];
  for (const line of logicalLines(text)) {
    const close = /^<\/\s*([A-Za-z]+)\s*>$/.exec(line);
    if (close) {
      stack.pop();
      continue;
    }
    const open = /^<\s*([A-Za-z]+)(.*?)>$/.exec(line);
    if (open) {
      const name = open[1].toLowerCase();
      const args = tokenize(open[2]);
      if (stack.includes("skip")) stack.push("skip");
      else if (TRANSPARENT.has(name)) stack.push("transparent");
      else if ((name === "directory" || name === "location") && args.length === 1 && !stack.some((s) => typeof s === "object")) {
        const path = normalizePath(args[0]);
        if (path === null) stack.push("skip");
        else {
          const section: Section = { kind: name, path, directives: [] };
          config.sections.push(section);
          stack.push(section);
        }
      } else stack.push("skip");
      continue;
    }
    if (stack.includes("skip")) continue;
    const [name, ...args] = tokenize(line);
    const directive = { name: name.toLowerCase(), args };
    const section = [...stack].reverse().find((s): s is Section => typeof s === "object");
    (section ? section.directives : config.global).push(directive);
  }
  return config;
}

const HEADER_ACTIONS = new Set(["set", "append", "add", "merge", "setifempty", "unset"]);

function headerRule(args: string[]): HeaderRule | null {
  let rest = args;
  let always = false;
  const cond = rest[0]?.toLowerCase();
  if (cond === "always" || cond === "onsuccess") {
    always = cond === "always";
    rest = rest.slice(1);
  }
  const action = rest[0]?.toLowerCase();
  const name = rest[1];
  if (action === undefined || !HEADER_ACTIONS.has(action) || name === undefined || !/^[A-Za-z0-9-]+$/.test(name)) return null;
  if (action === "unset") return { always, action, name, value: "" };
  const value = rest[2];
  if (value === undefined) return null;
  return { always, action: action as HeaderRule["action"], name, value };
}

type State = { indexes: boolean; denied: boolean; headers: HeaderRule[] };

function apply(state: State, directives: ApacheDirective[]): void {
  for (const d of directives) {
    if (d.name === "options" && d.args.length > 0) {
      const relative = d.args.map((a) => a.startsWith("+") || a.startsWith("-"));
      // Apache refuse un mélange des deux formes : la directive est ignorée.
      if (relative.every(Boolean)) {
        for (const a of d.args) if (a.slice(1).toLowerCase() === "indexes") state.indexes = a.startsWith("+");
      } else if (!relative.some(Boolean)) {
        state.indexes = d.args.some((a) => ["indexes", "all"].includes(a.toLowerCase()));
      }
    } else if (d.name === "require" && d.args.length === 2 && d.args[0].toLowerCase() === "all") {
      const v = d.args[1].toLowerCase();
      if (v === "denied") state.denied = true;
      else if (v === "granted") state.denied = false;
    } else if (d.name === "deny" && d.args.length === 2 && d.args[0].toLowerCase() === "from" && d.args[1].toLowerCase() === "all") {
      state.denied = true;
    } else if (d.name === "header") {
      const rule = headerRule(d.args);
      if (rule) state.headers.push(rule);
    }
  }
}

const within = (path: string, prefix: string) => prefix === "/" || path === prefix || path.startsWith(prefix + "/");

/**
 * Règles d'une requête : directives globales, puis sections `<Directory>` qui contiennent `dir` (des plus
 * courtes aux plus longues, ordre des fichiers à longueur égale), puis `<Location>` qui couvrent `urlPath`
 * (ordre des fichiers), comme la fusion d'Apache. Par défaut (2.4) : pas d'Indexes, accès permis.
 */
export function apacheAccess(configs: readonly ApacheConfig[], dir: string, urlPath: string): ApacheAccess {
  const state: State = { indexes: false, denied: false, headers: [] };
  for (const c of configs) apply(state, c.global);
  const sections = configs.flatMap((c) => c.sections);
  const depth = (p: string) => p.split("/").filter(Boolean).length;
  const dirs = sections
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => s.kind === "directory" && within(dir, s.path))
    .sort((a, b) => depth(a.s.path) - depth(b.s.path) || a.i - b.i);
  for (const { s } of dirs) apply(state, s.directives);
  const url = "/" + urlPath.split("/").filter(Boolean).join("/");
  for (const s of sections) if (s.kind === "location" && within(url, s.path)) apply(state, s.directives);
  return state;
}

/** Applique les règles `Header` à des en-têtes de réponse (sans `always`, seulement aux succès 2xx). */
export function applyHeaderRules(rules: readonly HeaderRule[], headers: Record<string, string>, status: number): void {
  for (const r of rules) {
    if (!r.always && (status < 200 || status >= 300)) continue;
    const key = Object.keys(headers).find((k) => k.toLowerCase() === r.name.toLowerCase());
    const current = key === undefined ? undefined : headers[key];
    if (r.action === "unset") {
      if (key !== undefined) delete headers[key];
      continue;
    }
    if (r.action === "setifempty" && current !== undefined) continue;
    if (r.action === "merge" && current?.split(",").some((v) => v.trim() === r.value)) continue;
    const value = current !== undefined && ["append", "add", "merge"].includes(r.action) ? `${current}, ${r.value}` : r.value;
    if (key !== undefined) delete headers[key];
    headers[key ?? r.name] = value;
  }
}
