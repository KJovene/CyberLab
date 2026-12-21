import { quoted, type LineGenerator } from "./quoting";

const OPTIONS = [
  "-n", "-b", "-s", "-E", "-T", "-v", "-A", "-e", "-t", "-u", "-nb", "-bn", "-sbE", "-An", "-nz", "-é", "-🔑", "--", "---",
  "--number", "--number-nonblank", "--squeeze-blank", "--show-all", "--show-ends", "--show-tabs", "--show-nonprinting",
  "--help", "--num", "--number=1", "-", "-h", "--version",
];

/** Fichiers du monde d'essai (`world.ts`), et chemins absents, interdits ou mal formés. */
const FILES = [
  "mission.txt", "w.txt", "c.txt", "vide", "nl", "-n", "é t.txt", "d/f", "d", "d/", "big", "🔑", "./w.txt", "../recrue/w.txt",
  "/home/recrue/w.txt", "/etc/shadow", "/etc/passwd", "/etc/group", "/etc/hosts", "//etc//hosts", "/etc", "/", "", "-", "absent",
  "w.txt/", "w.txt/x", "/dev/null", "/root", "/root/x", "vd", "e\u0301", "a".repeat(256), "-é", "CYBERLAB{x}", "a b", "\u00a0", " ",
  "mission.txt/..", ".", "..", "d/../w.txt", "absent/../w.txt", "$x`y`\"\\",
];

export const catLine: LineGenerator = (random) => {
  const argument = () => (random.oneIn(3) ? random.pick(OPTIONS) : quoted(random, random.pick(FILES)));
  return ["cat", ...random.list(0, 4, argument)].join(random.pick([" ", " ", " ", "  ", "\t"]));
};
