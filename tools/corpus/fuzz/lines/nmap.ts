import type { Random } from "../random";
import { quoted, type LineGenerator } from "./quoting";

const OPTIONS = ["-sV", "-sn", "-Pn", "-v", "-vv", "-vV", "--help", "-O", "-A", "-", "--", "-s", "-é", "-T4", "-sVn", "-p"];
const PORTS = ["22", "80", "8080", "81", "443", "0", "65535", "65536", "1", "", "00080", "21", "25", "3306", "9".repeat(20), "-1", "+5", "é", "8 0", " 80", "80 ", "1e3", "٣"];
const ODD_SPECS = ["-", "", "--", "-,", "1-2-3", "80,", "T:80", "-100", "65000-", "22;80", "*"];
const TARGETS = [
  "10.10.0.10", "10.10.0.20", "10.10.0.30", "10.10.0.99", "10.10.0.2", "10.10.0.0/24", "10.10.0.77/24", "10.10.0.0/25", "10.10.0.0/16",
  "10.10.0.0/024", "10.1.0.0/24", "10.1.0.1", "web01.test.local", "WEB02", "web03.TEST.local", "web01.studiopixel.local", "kali",
  "localhost", "127.0.0.1", "inconnu", "é", "", "-", "10.10.0.256", "010.10.0.10", "10.10.0.300/24", "1.2.3.4", "10.0.0.46",
  "10.10.0.10/", "10.10.0.0/24/", "10.10.0", "10.10.0.0/", "99.99.99.99", "0.0.0.0", "10.10.0.10 ", '"', `10.10.0.0/${"9".repeat(20)}`,
  "255.255.255.255",
];

function portSpec(random: Random): string {
  if (random.oneIn(8)) return random.pick(ODD_SPECS);
  const part = () => {
    const first = 1 + random.int(200);
    return random.pick([
      () => `${random.pick(PORTS)}-${random.pick(PORTS)}`,
      () => `${first}-${first + random.int(40)}`,
      () => `${1 + random.int(65535)}`,
      () => random.pick(["22", "80", "8080"]),
    ])();
  };
  return random.list(1, 4, part).join(",");
}

export const nmapLine: LineGenerator = (random) => {
  const argument = () => {
    switch (random.int(6)) {
      case 0:
        return random.pick(OPTIONS);
      case 1:
        return random.pick(["-p", "-p "]) + quoted(random, portSpec(random));
      case 2:
        return random.pick(["-sV", "-sn", "-Pn"]);
      default:
        return quoted(random, random.pick(TARGETS));
    }
  };
  return ["nmap", ...random.list(1, 5, argument)].join(" ");
};
