import type { Random } from "../random";
import { quoted, type LineGenerator } from "./quoting";

const SCHEMES = ["http://", "http://", "http://", "", "", "HTTP://", "https://", "ftp://", "htt+p.-1://", "1http://", "://", "é://", "http:/", "http:///"];
const HOSTS = [
  "10.10.0.10", "10.10.0.10", "10.10.0.20", "10.10.0.200", "10.10.0.10:8080", "10.10.0.20:8080", "10.10.0.10:80", "10.10.0.10:22",
  "10.10.0.10:81", "10.10.0.30", "web01.test.local", "WEB02", "Web03.test.local:8080", "10.1.0.1", "localhost", "localhost:8080",
  "127.9.9.9:8080", "kali:8080", "nulle.part", "10.10.0.99", "", "10.10.0.10:", "10.10.0.10:0", "10.10.0.10:65536", "10.10.0.10:080",
  "10.10.0.10:8é", "user@10.10.0.10", "é", "10.10.0.10:80:80", "[::1]", " 10.10.0.10", "LOCALHOST", "localhost.localdomain:8080",
  "web01.studiopixel.local",
];
/** Pages et fichiers du monde d'essai (`world.ts`), et chemins absents ou mal formés. */
const PATHS = [
  "", "/", "/index.html", "/login", "/old", "/keep", "/see", "/tls", "/ftp", "/loop", "/lost", "/bad", "/odd", "/echo", "/a.TXT", "/sub",
  "/sub/", "//sub//", "/sub/in", "/sub/in/", "/priv", "/priv/", "/priv/s.txt", "/noidx/", "/noidx", "/a b/", "/a%20b/", "/a b", "/di/",
  "/di", "/di/index.html", "/absent", "/é", "/../etc/passwd", "/sub/..", "/sub/../", "/./", '/<b>&"', "/sub/x.bin", "/sub/.cache",
  "/sub/é&<b>.html", "/sub/a%3Fb", "//login", "/login/", "/index.html/", "/🔑", "/etc", "/robots.txt", "\\",
];
const FORMS = [
  "user=webadmin&pass=Pixel2024!", "user=webadmin&pass=Pixel2024%21", "pass=Pixel2024!&user=webadmin", "user=webadmin",
  "user=x&user=webadmin&pass=Pixel2024%21", "user=webadmin&pass=", "user=&pass=", "USER=webadmin&pass=Pixel2024!",
];
/** Morceaux de formulaire, bien ou mal encodés. */
export const VALUES = [
  "user", "pass", "webadmin", "Pixel2024!", "é", "🔑", "%C3%A9", "%c3", "%", "%2", "%zz", "a+b", "%2B", "", "=", "a=b", "\u00a0", " x ",
  "%26", "%F0%9F%94%91", "%ED%A0%80", "%00", "%é1", "1", "0", "2", "%+1", "%u00e9", "\\", "\r",
];
const HEADERS = [
  "Host: autre", "Host: a:8080", "host:", "Host: é:80", "Content-Type: text/plain", "X", "X:", ":x", " : y", "Content-Type:", "Host:x:",
  "content-type: Application/X-WWW-Form-Urlencoded; charset=x", "HOST : z:99", "Host: :80", "__proto__: 1",
];
const FLAGS = ["-i", "-I", "-s", "-S", "-L", "-iL", "-sL", "-sS", "-Li", "-IL", "--include", "--head", "--silent", "--show-error", "--location", "-sI", "--help"];
const ODD_OPTIONS = [
  "-o", "-v", "-k", "-u", "-é", "--compressed", "--", "---", "-", "-X", "-d", "-H", "--data", "-sz", "--data=a", "-O", "-d @f", "-d '@'",
  "-iX", "--request",
];

function form(random: Random): string {
  if (random.oneIn(4)) return random.pick(FORMS);
  const field = () => random.pick(VALUES) + random.pick(["=", "=", "", "=="]) + random.pick(VALUES);
  return random.list(0, 3, field).join(random.pick(["&", "&", "&&", ";"]));
}

function address(random: Random): string {
  const query = random.oneIn(3) ? `?${form(random)}` : "";
  const fragment = random.oneIn(8) ? random.pick(["#", "#a", "#a?b", "#\u2028", "#x\ry"]) : "";
  return random.pick(SCHEMES) + random.pick(HOSTS) + random.pick(PATHS) + query + fragment;
}

export const curlLine: LineGenerator = (random) => {
  const word = (text: string) => quoted(random, text);
  const argument = () => {
    switch (random.int(9)) {
      case 0:
        return random.pick(FLAGS);
      case 1:
        return random.pick(["-d ", "-d", "--data ", "-id "]) + word(form(random));
      case 2:
        return `-X ${word(random.pick(["GET", "POST", "PUT", "HEAD", "get", "DELETE", "é", "", 'P"', "a b"]))}`;
      case 3:
        return random.pick(["-H ", "-H", "--header "]) + word(random.pick(HEADERS));
      case 4:
        return random.pick(ODD_OPTIONS);
      case 5:
        return `-d ${word(form(random))}`;
      case 6:
        return "-L";
      case 7:
        return "-i";
      default:
        return word(address(random));
    }
  };
  const target = random.oneIn(10) ? [] : [word(address(random))];
  return ["curl", ...random.list(0, 3, argument), ...target].join(" ");
};

/** Redirections du monde d'essai, suivies : trop rares parmi les autres lignes pour être bien couvertes. */
export const redirectedLine: LineGenerator = (random) => {
  const request = random.pick(["", "", "-X PUT ", "-I ", `-d ${quoted(random, form(random))} `, `-d ${quoted(random, random.pick(FORMS))} `]);
  const page = random.pick(["/old", "/keep", "/see", "/tls", "/ftp", "/loop", "/lost", "/bad", "/sub", "/di"]);
  return `curl ${random.pick(["-L", "-iL", "-sL"])} ${request}http://${random.pick(["10.10.0.10", "10.10.0.20:8080", "web02"])}${page}`;
};
