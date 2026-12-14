/**
 * Séquences d'échappement à barre oblique inverse :
 * - `ansi` : `$'…'` de bash (`\'`, `\"`, `\?`, octal `\nnn`, `\cX`) ;
 * - `echo` : `echo -e` et `%b` de printf (octal `\0nnn`, `\c` arrête toute la sortie) ;
 * - `printf` : format de printf (octal `\nnn`, `\"`).
 */
export function decodeEscapes(s: string, mode: "ansi" | "echo" | "printf"): { text: string; stop: boolean } {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c !== "\\" || i + 1 >= s.length) {
      out += c;
      continue;
    }
    const n = s[++i];
    const simple: Record<string, string> = { a: "\x07", b: "\b", e: "\x1b", E: "\x1b", f: "\f", n: "\n", r: "\r", t: "\t", v: "\v", "\\": "\\" };
    if (n in simple) {
      out += simple[n];
    } else if (n === "c" && mode === "echo") {
      return { text: out, stop: true };
    } else if (n === "c" && mode === "ansi" && i + 1 < s.length) {
      out += String.fromCharCode(s.charCodeAt(++i) & 0x1f);
    } else if ((n === "'" || n === "?") && mode === "ansi") {
      out += n;
    } else if (n === '"' && mode !== "echo") {
      out += n;
    } else if (/[0-7]/.test(n) && (mode !== "echo" || n === "0")) {
      // Octal : jusqu'à 3 chiffres (après le 0 initial pour echo).
      let digits = mode === "echo" ? "" : n;
      while (digits.length < 3 && i + 1 < s.length && /[0-7]/.test(s[i + 1])) digits += s[++i];
      out += String.fromCharCode(parseInt(digits || "0", 8) & 0xff);
    } else if (n === "x" && /[0-9A-Fa-f]/.test(s[i + 1] ?? "")) {
      let hex = "";
      while (hex.length < 2 && /[0-9A-Fa-f]/.test(s[i + 1] ?? "")) hex += s[++i];
      out += String.fromCharCode(parseInt(hex, 16));
    } else if ((n === "u" || n === "U") && /[0-9A-Fa-f]/.test(s[i + 1] ?? "")) {
      let hex = "";
      const max = n === "u" ? 4 : 8;
      while (hex.length < max && /[0-9A-Fa-f]/.test(s[i + 1] ?? "")) hex += s[++i];
      const code = parseInt(hex, 16);
      out += code <= 0x10ffff ? String.fromCodePoint(code) : "�";
    } else {
      out += "\\" + n;
    }
  }
  return { text: out, stop: false };
}
