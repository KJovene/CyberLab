/** Configurations d'Apache tirées au sort, bien ou mal écrites, et lignes `curl` qui en montrent l'effet. */
import type { Random } from "./random";
import type { LineGenerator } from "./lines/quoting";

const NAMES = ["Options", "options", "Require", "Deny", "Header", "HEADER", "Listen", "Allow", "é", "İ"];
/** Sans nombre seul : comme nom d'en-tête, sa place est une divergence acceptée (`DIVERGENCES.md`). */
const ARGUMENTS = [
  "Indexes", "+Indexes", "-Indexes", "+FollowSymLinks", "None", "All", "all", "denied", "granted", "from", "always", "onsuccess", "ALWAYS",
  "set", "setifempty", "append", "add", "merge", "unset", "Set", "X-A", "x-a", "X_B", "Server", "Date", "Content-Type", "Location", '"a b"',
  "'c \"d'", '"q\\"r"', '""', '"open', "é", "a\\", "1, 2", "K",
];
const PATHS = [
  "/", "/var/www", "/var/www/", "/var/www/html", "/var/www/html/", "/var/www/html/sub", "//var//www/html/priv/", "/var/www/html/su", "/var/*",
  "relatif", '"/var/www/html/a b"', "/sub", "/priv", "/login", "/sub/in/", "/etc", "/é",
];
const ODD_TAGS = [
  "<VirtualHost *:80>", "<IfModule mod_x.c>", "<IfModule>", "<Files x>", "<DirectoryMatch />", "</x>", "</>", "<>", "< Directory /var >",
  "</ Directory >", "<Directory>", "<Directory /a /b>", "<Directory /var", "<directory /var/www/html >", "<IfVersion>", "<If-x>", "</a b>",
];

function configLine(random: Random): string {
  const headerRule = () =>
    [
      `Header ${random.pick(["", "always ", "onsuccess "])}${random.pick(["set", "append", "merge", "setifempty", "unset", "add"])}`,
      random.pick(["X-A", "X-B", "Server", "Date", "Content-Type", "x-a"]),
      random.pick(ARGUMENTS),
    ].join(" ");
  const anyDirective = () => `${random.pick(NAMES)} ${random.list(0, 4, () => random.pick(ARGUMENTS)).join(random.pick([" ", "  ", "\t"]))}`;
  return random.weighted([
    { weight: 1, make: () => `<Directory ${random.pick(PATHS)}>` },
    { weight: 1, make: () => "</Directory>" },
    { weight: 1, make: () => `<Location ${random.pick(PATHS)}>` },
    { weight: 1, make: () => "</Location>" },
    { weight: 1, make: () => random.pick(ODD_TAGS) },
    { weight: 1, make: () => random.pick(["</VirtualHost>", "</IfModule>", "</Files>"]) },
    { weight: 1, make: () => random.pick(["Options Indexes", "Options +Indexes", "Require all granted", "Require all denied", "Deny from all"]) },
    { weight: 1, make: () => random.pick(["#", " # x", "", "\u00a0", "# a \\"]) },
    { weight: 2, make: headerRule },
    { weight: 4, make: anyDirective },
  ]).make();
}

export function apacheConfig(random: Random): string {
  const line = () => random.pick(["", "", " ", "\t"]) + configLine(random) + random.pick(["", "", "", " ", "\\", "\r"]);
  return random.list(1, 12, line).join("\n");
}

export const configuredSiteLine: LineGenerator = (random) => {
  const options = random.pick(["-i", "-i", "-iL", "-I", "-i -X POST", "-i -d a=1"]);
  const path = random.pick([
    "/", "/sub", "/sub/", "/priv/", "/priv/s.txt", "/a b/", "/absent", "/login", "/sub/in/", "/old", "/di/", "/odd", "/../x", "//sub/", "/noidx/",
  ]);
  return `curl ${options} 'http://${random.pick(["10.10.0.10", "10.10.0.200"])}${path}'`;
};
