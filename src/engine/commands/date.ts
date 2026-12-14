import { q, unsupportedOption } from "./fs";
import { MAX_OUTPUT } from "./limits";
import { TextOutput } from "./textio";
import type { Command, CommandContext, CommandResult } from "./types";

/**
 * `date` de GNU coreutils sur l'horloge simulée du monde (`world.clock()`, la même pour le navigateur
 * et le rejeu) : `+FORMAT` (conversions de strftime), `-d` (formes simples), `-u`, `-I`, `-R`. Fuseau :
 * UTC par défaut ; la variable `TZ` (exportée) n'est prise en compte que pour UTC/GMT et les décalages
 * fixes POSIX (`TZ=UTC-2` : UTC+02:00) ; un fuseau nommé (`Europe/Paris`) est refusé clairement plutôt
 * que d'afficher une heure fausse.
 */

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Fuseau fixe : décalage à l'est d'UTC (secondes) et abréviation (`%Z`). */
export interface Zone {
  offset: number;
  abbr: string;
}

const UTC: Zone = { offset: 0, abbr: "UTC" };

/** Fuseau de `TZ` ; `null` s'il n'est pas simulé (fuseau nommé, heure d'été). */
export function parseTz(tz: string | undefined): Zone | null {
  if (tz === undefined || tz === "") return UTC;
  const t = tz.startsWith(":") ? tz.slice(1) : tz;
  const named: Record<string, string> = { UTC: "UTC", "Etc/UTC": "UTC", Universal: "UTC", Zulu: "UTC", "Etc/Universal": "UTC", "Etc/Zulu": "UTC", GMT: "GMT", "Etc/GMT": "GMT", GMT0: "GMT", "Etc/GMT0": "GMT", Greenwich: "GMT" };
  if (named[t]) return { offset: 0, abbr: named[t] };
  // POSIX : NOM décalage, où le décalage est à l'OUEST d'UTC (`UTC-2` = deux heures d'avance).
  const m = /^(?:([A-Za-z]{3,})|<([A-Za-z0-9+-]{3,})>)([+-]?)(\d{1,2})(?::(\d{2})(?::(\d{2}))?)?$/.exec(t);
  if (!m) return null;
  const west = Number(m[4]) * 3600 + Number(m[5] ?? 0) * 60 + Number(m[6] ?? 0);
  if (west > 24 * 3600) return null;
  return { offset: (m[3] === "-" ? 1 : -1) * west, abbr: m[1] ?? m[2] };
}

const pad = (n: number, w: number, c = "0") => String(n).padStart(w, c);

/** Numéro de semaine ISO 8601 et année ISO d'une date (champs UTC de `d`, déjà décalée). */
function isoWeek(d: Date): { week: number; year: number } {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = (t.getUTCDay() + 6) % 7;
  t.setUTCDate(t.getUTCDate() - day + 3);
  const year = t.getUTCFullYear();
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const week = 1 + Math.round(((t.getTime() - jan4.getTime()) / 86400000 - 3 + ((jan4.getUTCDay() + 6) % 7)) / 7);
  return { week, year };
}

/** Largeur de champ (`%10Y`) au plus. */
export const MAX_FIELD_WIDTH = 1024;

/** Format refusé (largeur de champ trop grande). */
export class FormatError extends Error {}

/**
 * `strftime` de GNU (locale C) ; drapeaux `-` `_` `0` `^` `#` et largeur (au plus `MAX_FIELD_WIDTH`,
 * sinon `FormatError`). Le texte produit s'arrête juste après `MAX_OUTPUT` (le shell le tronque).
 */
export function strftime(format: string, ms: number, zone: Zone): string {
  const d = new Date(ms + zone.offset * 1000);
  const Y = d.getUTCFullYear();
  const mon = d.getUTCMonth();
  const day = d.getUTCDate();
  const H = d.getUTCHours();
  const M = d.getUTCMinutes();
  const S = d.getUTCSeconds();
  const wday = d.getUTCDay();
  const yday = Math.floor((Date.UTC(Y, mon, day) - Date.UTC(Y, 0, 1)) / 86400000);
  const off = (colons: number) => {
    const sign = zone.offset < 0 ? "-" : "+";
    const a = Math.abs(zone.offset);
    const parts = [pad(Math.floor(a / 3600), 2), pad(Math.floor((a % 3600) / 60), 2), pad(a % 60, 2)];
    if (colons === 0) return sign + parts.slice(0, 2).join("");
    // `%:::z` : précision minimale (`+02`, `+05:30`).
    if (colons >= 3) return sign + parts.slice(0, a % 60 !== 0 ? 3 : a % 3600 !== 0 ? 2 : 1).join(":");
    return sign + parts.slice(0, colons + 1).join(":");
  };
  let out = "";
  for (let i = 0; i < format.length && out.length <= MAX_OUTPUT; i++) {
    const c = format[i];
    if (c !== "%" || i === format.length - 1) {
      out += c;
      continue;
    }
    const start = i;
    let flag = "";
    while ("-_0^#".includes(format[i + 1] ?? "x") && i + 1 < format.length) flag += format[++i];
    let width = "";
    while (/[0-9]/.test(format[i + 1] ?? "")) width += format[++i];
    if (width !== "" && Number(width) > MAX_FIELD_WIDTH) throw new FormatError(`largeur de champ limitée à ${MAX_FIELD_WIDTH} (%${width}…)`);
    let colons = 0;
    while (format[i + 1] === ":") {
      colons++;
      i++;
    }
    const conv = format[++i];
    // Nombre : remplissage par défaut (zéros ou espaces), changé par les drapeaux.
    const num = (n: number, w: number, fill = "0") => {
      const f = flag.includes("-") ? "" : flag.includes("_") ? " " : flag.includes("0") ? "0" : fill;
      const ww = width === "" ? w : Number(width);
      if (f === "") return String(n);
      const s = String(Math.abs(n)).padStart(ww - (n < 0 ? 1 : 0), f);
      return n < 0 ? `-${s}` : s;
    };
    // `#` : casse inversée (GNU) : majuscules pour les noms, minuscules pour %Z et %p.
    const text = (s: string, swapLower = false) => {
      const up = flag.includes("^") ? s.toUpperCase() : flag.includes("#") ? (swapLower ? s.toLowerCase() : s.toUpperCase()) : s;
      return width === "" ? up : up.padStart(Number(width), flag.includes("0") ? "0" : " ");
    };
    const h12 = H % 12 === 0 ? 12 : H % 12;
    switch (conv) {
      case "a": out += text(DAYS[wday].slice(0, 3)); break;
      case "A": out += text(DAYS[wday]); break;
      case "b": case "h": out += text(MONTHS[mon].slice(0, 3)); break;
      case "B": out += text(MONTHS[mon]); break;
      case "c": out += text(strftime("%a %b %e %H:%M:%S %Y", ms, zone)); break;
      case "C": out += num(Math.floor(Y / 100), 2); break;
      case "d": out += num(day, 2); break;
      case "D": out += text(strftime("%m/%d/%y", ms, zone)); break;
      case "e": out += num(day, 2, " "); break;
      case "F": out += text(strftime("%Y-%m-%d", ms, zone)); break;
      case "g": out += num(isoWeek(d).year % 100, 2); break;
      case "G": out += num(isoWeek(d).year, 4); break;
      case "H": out += num(H, 2); break;
      case "I": out += num(h12, 2); break;
      case "j": out += num(yday + 1, 3); break;
      case "k": out += num(H, 2, " "); break;
      case "l": out += num(h12, 2, " "); break;
      case "m": out += num(mon + 1, 2); break;
      case "M": out += num(M, 2); break;
      case "n": out += "\n"; break;
      case "N": out += pad(((ms % 1000) + 1000) % 1000, 3) + "000000"; break;
      case "p": out += text(H < 12 ? "AM" : "PM", true); break;
      case "P": out += text(H < 12 ? "am" : "pm"); break;
      case "q": out += num(Math.floor(mon / 3) + 1, 1); break;
      case "r": out += text(strftime("%I:%M:%S %p", ms, zone)); break;
      case "R": out += text(strftime("%H:%M", ms, zone)); break;
      case "s": out += num(Math.floor(ms / 1000), 1); break;
      case "S": out += num(S, 2); break;
      case "t": out += "\t"; break;
      case "T": out += text(strftime("%H:%M:%S", ms, zone)); break;
      case "u": out += num(wday === 0 ? 7 : wday, 1); break;
      case "U": out += num(Math.floor((yday + 7 - wday) / 7), 2); break;
      case "V": out += num(isoWeek(d).week, 2); break;
      case "w": out += num(wday, 1); break;
      case "W": out += num(Math.floor((yday + 7 - ((wday + 6) % 7)) / 7), 2); break;
      case "x": out += text(strftime("%m/%d/%y", ms, zone)); break;
      case "X": out += text(strftime("%H:%M:%S", ms, zone)); break;
      case "y": out += num(Y % 100, 2); break;
      case "Y": out += num(Y, 4); break;
      case "z": out += off(colons); break;
      case "Z": out += text(zone.abbr, true); break;
      case "%": out += "%"; break;
      // Conversion inconnue : recopiée telle quelle, comme GNU.
      default: out += format.slice(start, i + 1);
    }
  }
  return out;
}

const WEEKDAY = /^(mon(day)?|tue(s(day)?)?|wed(nesday)?|thu(rs(day)?)?|fri(day)?|sat(urday)?|sun(day)?)$/;
const MONTH = /^(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sept?(ember)?|oct(ober)?|nov(ember)?|dec(ember)?)$/;

/** Dates représentables (comme `Date` de JavaScript) ; au-delà, « invalid date ». */
const MAX_TIME_MS = 8.64e15;

const UNITS: Record<string, { ms?: number; months?: number }> = {
  sec: { ms: 1000 },
  second: { ms: 1000 },
  min: { ms: 60_000 },
  minute: { ms: 60_000 },
  hour: { ms: 3_600_000 },
  day: { ms: 86_400_000 },
  week: { ms: 7 * 86_400_000 },
  fortnight: { ms: 14 * 86_400_000 },
  month: { months: 1 },
  year: { months: 12 },
};

/** Ajoute des mois au calendrier du fuseau (31 janvier + 1 mois = 3 mars, comme GNU). */
function addMonths(ms: number, n: number, zone: Zone): number {
  const d = new Date(ms + zone.offset * 1000);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.getTime() - zone.offset * 1000;
}

/**
 * Formes simples de `date -d` : `@SECONDES`, `now`/`today`/`yesterday`/`tomorrow`, `AAAA-MM-JJ` (avec
 * une heure `HH:MM[:SS]`, un `T`, un `Z` ou `±hh:mm` facultatifs), `HH:MM[:SS]`, puis des décalages
 * (`+3 days`, `2 hours ago`, `next week`, `last month`). `null` si la date n'est pas comprise.
 */
export function parseDateString(input: string, now: number, zone: Zone): number | null {
  let s = input.trim().toLowerCase().replace(/\s+/g, " ");
  if (s === "") return startOfDay(now, zone);
  const epoch = /^@([+-]?\d+(?:\.\d+)?)$/.exec(s);
  if (epoch) {
    const v = Math.round(Number(epoch[1]) * 1000);
    return Number.isFinite(v) && Math.abs(v) < MAX_TIME_MS ? v : null;
  }
  let base = now;
  const abs = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ t](\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?)? ?(z|utc|[+-]\d{2}:?\d{2})?(?=$| )/.exec(s);
  if (abs) {
    const [, y, mo, d, hh, mm, ss, frac, tz] = abs;
    if (Number(mo) < 1 || Number(mo) > 12 || Number(d) < 1 || Number(d) > 31 || Number(hh ?? 0) > 23 || Number(mm ?? 0) > 59 || Number(ss ?? 0) > 60) return null;
    const local = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(hh ?? 0), Number(mm ?? 0), Number(ss ?? 0), Number((frac ?? "0").slice(0, 3).padEnd(3, "0")));
    // 30 février, 31 avril… : la date n'existe pas (Date.UTC la ferait glisser au mois suivant).
    if (new Date(local).getUTCDate() !== Number(d)) return null;
    let offset = zone.offset;
    if (tz === "z" || tz === "utc") offset = 0;
    else if (tz) {
      const t = /([+-])(\d{2}):?(\d{2})/.exec(tz)!;
      offset = (t[1] === "-" ? -1 : 1) * (Number(t[2]) * 3600 + Number(t[3]) * 60);
    }
    base = local - offset * 1000;
    s = s.slice(abs[0].length).trim();
  } else {
    const time = /^(\d{1,2}):(\d{2})(?::(\d{2}))?(?=$| )/.exec(s);
    if (time) {
      if (Number(time[1]) > 23 || Number(time[2]) > 59) return null;
      base = startOfDay(now, zone) + (Number(time[1]) * 3600 + Number(time[2]) * 60 + Number(time[3] ?? 0)) * 1000;
      s = s.slice(time[0].length).trim();
    }
  }
  const words = s === "" ? [] : s.split(" ");
  let result = base;
  let k = 0;
  while (k < words.length) {
    const w = words[k];
    if (w === "now") {
      k++;
      continue;
    }
    if (w === "today") {
      k++;
      continue;
    }
    if (w === "yesterday" || w === "tomorrow") {
      result += (w === "yesterday" ? -1 : 1) * 86_400_000;
      k++;
      continue;
    }
    // [+-]N unité[s] [ago] ; next/last unité.
    let n: number;
    if (w === "next" || w === "last") {
      n = w === "next" ? 1 : -1;
      k++;
    } else if (/^[+-]?\d+$/.test(w)) {
      n = Number(w);
      k++;
    } else if (/^[+-]?\d+[a-z]+$/.test(w)) {
      const m = /^([+-]?\d+)([a-z]+)$/.exec(w)!;
      n = Number(m[1]);
      words.splice(k, 1, m[1], m[2]);
      k++;
    } else n = 1;
    const unitWord = words[k];
    if (unitWord === undefined) return null;
    if (WEEKDAY.test(unitWord) || MONTH.test(unitWord)) {
      throw new FormatError(`les jours et les mois écrits en toutes lettres (« ${input} ») ne sont pas simulés dans date -d : écris une date AAAA-MM-JJ ou un décalage (« 2 days ago »)`);
    }
    const unit = UNITS[unitWord.replace(/s$/, "")];
    if (!unit) return null;
    k++;
    if (words[k] === "ago") {
      n = -n;
      k++;
    }
    result = unit.ms !== undefined ? result + n * unit.ms : addMonths(result, n * unit.months!, zone);
  }
  return Number.isFinite(result) && Math.abs(result) < MAX_TIME_MS ? result : null;
}

function startOfDay(ms: number, zone: Zone): number {
  const local = ms + zone.offset * 1000;
  return local - (((local % 86_400_000) + 86_400_000) % 86_400_000) - zone.offset * 1000;
}

const ISO_FORMATS: Record<string, string> = {
  date: "%Y-%m-%d",
  hours: "%Y-%m-%dT%H%:z",
  minutes: "%Y-%m-%dT%H:%M%:z",
  seconds: "%Y-%m-%dT%H:%M:%S%:z",
  ns: "%Y-%m-%dT%H:%M:%S,%N%:z",
};

const date: Command = {
  name: "date",
  summary: "Affiche la date et l'heure (du monde simulé).",
  manual: {
    synopsis: ["date [-u] [-d date] [+format]", "date [-I[précision] | -R]"],
    description: [
      "date affiche la date et l'heure. Dans CyberLab, c'est l'heure du monde simulé : elle avance d'une seconde à chaque commande.",
      "Format : %Y année, %m mois, %d jour, %H:%M:%S heure, %s secondes depuis 1970, %F date ISO, %T heure. Fuseau : UTC par défaut ; TZ=UTC-1 date affiche l'heure d'UTC+01:00 (le signe est inversé).",
    ],
    options: [
      ["+format", "choisit l'affichage."],
      ["-d date", "affiche une autre date : '2026-01-01', '@1700000000', '2 days ago', tomorrow (aussi --date=date)."],
      ["-u", "en temps universel, UTC (aussi --utc)."],
      ["-I", "format ISO 8601 ; -Iseconds avec l'heure (aussi --iso-8601=)."],
      ["-R", "format des e-mails (aussi --rfc-email)."],
    ],
    notSimulated: "les fuseaux nommés (TZ=Europe/Paris), le réglage de l'heure (-s), -r, -f.",
    examples: [
      ["date", "la date et l'heure du monde simulé."],
      ["date +%Y-%m-%d", "la date du jour, par exemple 2026-12-10."],
      ["date -d @1700000000", "convertit un horodatage Unix en date."],
      ["touch log-$(date +%s)", "un nom de fichier qui contient la date."],
    ],
    seeAlso: ["uptime", "touch"],
  },
  run(ctx: CommandContext): CommandResult {
    let utc = false;
    let dateStr: string | undefined;
    let format: string | undefined;
    const args = ctx.argv.slice(1);
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a.startsWith("+")) {
        if (format !== undefined) return { stdout: "", stderr: `date: extra operand ${q(a)}\nTry 'date --help' for more information.`, exitCode: 1 };
        format = a.slice(1);
      } else if (a === "-u" || a === "--utc" || a === "--universal") utc = true;
      else if (a === "-d" || a === "--date") {
        dateStr = args[++i];
        if (dateStr === undefined) return { stdout: "", stderr: `date: option requires an argument -- 'd'\nTry 'date --help' for more information.`, exitCode: 1 };
      } else if (a.startsWith("-d") && !a.startsWith("--")) dateStr = a.slice(2);
      else if (a.startsWith("--date=")) dateStr = a.slice(7);
      else if (a === "-R" || a === "--rfc-email") format = "%a, %d %b %Y %H:%M:%S %z";
      else if (a === "-I" || a.startsWith("-I") || a === "--iso-8601" || a.startsWith("--iso-8601=")) {
        const spec = a.startsWith("--") ? a.slice(11) : a.slice(2);
        const f = ISO_FORMATS[spec === "" ? "date" : spec];
        if (f === undefined) return { stdout: "", stderr: `date: invalid argument ${q(spec)} for '--iso-8601'\nValid arguments are:\n  - 'hours'\n  - 'minutes'\n  - 'date'\n  - 'seconds'\n  - 'ns'\nTry 'date --help' for more information.`, exitCode: 1 };
        format = f;
      } else if (a === "-s" || a.startsWith("--set")) {
        return { stdout: "", stderr: "date: (CyberLab) le réglage de l'heure (-s) n'est pas simulé : l'horloge du monde avance seule.", exitCode: 1 };
      } else if (a.startsWith("-") && a.length > 1) return unsupportedOption("date", a);
      else return { stdout: "", stderr: `date: (CyberLab) le réglage de l'heure (date ${a}) n'est pas simulé : pour un affichage choisi, écris date +FORMAT.`, exitCode: 1 };
    }
    let zone = UTC;
    if (!utc) {
      const tz = ctx.session.exported.has("TZ") ? ctx.session.env.get("TZ") : undefined;
      const z = parseTz(tz);
      if (z === null) {
        return {
          stdout: "",
          stderr: `date: (CyberLab) fuseau horaire TZ=${q(tz ?? "")} non simulé : utilise TZ=UTC, ou un décalage fixe (TZ=UTC-1 pour UTC+01:00).`,
          exitCode: 1,
        };
      }
      zone = z;
    }
    const now = ctx.world.clock().getTime();
    let ms = now;
    try {
      if (dateStr !== undefined) {
        const parsed = parseDateString(dateStr, now, zone);
        if (parsed === null) return { stdout: "", stderr: `date: invalid date ${q(dateStr)}`, exitCode: 1 };
        ms = parsed;
      }
      const out = new TextOutput(ctx, "date");
      out.add(strftime(format ?? "%a %b %e %H:%M:%S %Z %Y", ms, zone) + "\n");
      return out.result([]);
    } catch (e) {
      if (!(e instanceof FormatError)) throw e;
      return { stdout: "", stderr: `date: (CyberLab) ${e.message}`, exitCode: 1 };
    }
  },
};

export const dateCommands: Command[] = [date];
