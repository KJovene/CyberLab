/**
 * Mise en forme des nombres de `printf` de C (GNU libc), partagée par le `printf` de bash et `awk` :
 * entiers (`%d %i %u %o %x %X`) et nombres à virgule (`%e %f %g` et majuscules) au chiffre près — la
 * valeur exacte du double, arrondie au plus proche et à égalité vers le pair, comme la glibc.
 */

/** `%d %i %u %o %x %X` : chiffres, précision (zéros minimum), `#`, signe, zéros de remplissage. */
export function formatInteger(conv: string, v: bigint, flags: string, width: number, precision: number | undefined): string {
  const signed = conv === "d" || conv === "i";
  const value = signed ? v : BigInt.asUintN(64, v);
  const magnitude = value < BigInt(0) ? -value : value;
  const radix = conv === "o" ? 8 : conv === "x" || conv === "X" ? 16 : 10;
  // C : une valeur nulle avec une précision nulle ne produit aucun chiffre.
  let digits = precision === 0 && magnitude === BigInt(0) ? "" : magnitude.toString(radix);
  if (conv === "X") digits = digits.toUpperCase();
  if (precision !== undefined) digits = digits.padStart(precision, "0");
  if (flags.includes("#") && conv === "o" && !digits.startsWith("0")) digits = `0${digits}`;
  if (flags.includes("#") && radix === 16 && magnitude !== BigInt(0)) digits = (conv === "x" ? "0x" : "0X") + digits;
  let sign = "";
  if (value < BigInt(0)) sign = "-";
  else if (signed && flags.includes("+")) sign = "+";
  else if (signed && flags.includes(" ")) sign = " ";
  if (flags.includes("0") && !flags.includes("-") && precision === undefined) digits = digits.padStart(width - sign.length, "0");
  return sign + digits;
}

/** Chiffres décimaux exacts d'un double au plus (au-delà, son développement décimal ne contient que des zéros). */
const EXACT_DIGITS = 1100;
const big = (n: number) => BigInt(n);

/** `a × 10^k` arrondi au plus proche, à égalité vers le pair (comme printf de C), pour `a` fini et positif. */
function scaledRound(a: number, k: number): bigint {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, a);
  const hi = view.getUint32(0);
  const exp = (hi >>> 20) & 0x7ff;
  let m = (big(hi & 0xfffff) << big(32)) | big(view.getUint32(4));
  let e = -1074;
  if (exp !== 0) {
    m |= big(1) << big(52);
    e = exp - 1075;
  }
  let num = m;
  let den = big(1);
  if (e >= 0) num <<= big(e);
  else den <<= big(-e);
  if (k >= 0) num *= big(10) ** big(k);
  else den *= big(10) ** big(-k);
  const q = num / den;
  const twice = (num % den) * big(2);
  return twice > den || (twice === den && q % big(2) === big(1)) ? q + big(1) : q;
}

/** `%.pf` exact. */
function fixed(a: number, p: number): string {
  const exact = Math.min(p, EXACT_DIGITS);
  let digits = scaledRound(a, exact).toString();
  if (exact === 0) return digits;
  digits = digits.padStart(exact + 1, "0");
  return `${digits.slice(0, -exact)}.${digits.slice(-exact)}${"0".repeat(p - exact)}`;
}

/** `%.pe` exact : mantisse et exposant (au moins deux chiffres). */
function expo(a: number, p: number): { text: string; x: number } {
  const exact = Math.min(p, EXACT_DIGITS);
  let x = a === 0 ? 0 : Number(a.toExponential().split("e")[1]);
  let q = scaledRound(a, exact - x);
  if (a !== 0 && q >= big(10) ** big(exact + 1)) q = scaledRound(a, exact - ++x);
  else if (a !== 0 && q < big(10) ** big(exact)) q = scaledRound(a, exact - --x);
  const digits = q.toString().padStart(exact + 1, "0");
  const mantissa = exact === 0 && p === 0 ? digits : `${digits[0]}.${digits.slice(1)}${"0".repeat(p - exact)}`;
  const ax = Math.abs(x);
  return { text: `${mantissa}e${x < 0 ? "-" : "+"}${ax < 10 ? "0" : ""}${ax}`, x };
}

/** `%e %f %g` (et majuscules) de C. */
export function formatFloat(conv: string, n: number, flags: string, width: number, prec: number | undefined): string {
  const lower = conv.toLowerCase();
  let sign = n < 0 || Object.is(n, -0) ? "-" : flags.includes("+") ? "+" : flags.includes(" ") ? " " : "";
  if (!Number.isFinite(n)) {
    if (Number.isNaN(n)) sign = flags.includes("+") ? "+" : sign === "-" ? "-" : "";
    const body = Number.isNaN(n) ? "nan" : "inf";
    return sign + (conv === lower ? body : body.toUpperCase());
  }
  const a = Math.abs(n);
  const p = prec ?? 6;
  let body: string;
  if (lower === "f") body = fixed(a, p);
  else if (lower === "e") body = expo(a, p).text;
  else {
    // Sans `#`, les zéros de fin sont retirés : au-delà des chiffres exacts d'un double, la précision
    // ne change rien (borne du coût d'un `%.1000000g`).
    const alt = flags.includes("#");
    const P = Math.min(p === 0 ? 1 : p, alt ? Infinity : EXACT_DIGITS);
    const e = expo(a, P - 1);
    const x = e.x;
    if (x < -4 || x >= P) {
      body = e.text;
      if (!alt) body = body.replace(/\.?0+e/, "e");
    } else {
      body = fixed(a, Math.max(0, P - 1 - x));
      if (!alt && body.includes(".")) body = body.replace(/\.?0+$/, "");
    }
  }
  if (conv !== lower) body = body.toUpperCase();
  if (flags.includes("0") && !flags.includes("-")) body = body.padStart(width - sign.length, "0");
  return sign + body;
}

