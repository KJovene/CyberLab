import { describe, expect, it } from "vitest";
import { apacheAccess, applyHeaderRules, parseApacheConfig } from "./apacheConf";

const UBUNTU = `# apache2.conf (extrait)
<Directory />
	Options FollowSymLinks
	AllowOverride None
	Require all denied
</Directory>

<Directory /var/www/>
	Options Indexes FollowSymLinks
	AllowOverride None
	Require all granted
</Directory>
`;

const access = (site: string, dir: string, url = "/") =>
  apacheAccess([parseApacheConfig(UBUNTU), parseApacheConfig(site)], dir, url);

describe("configuration Apache", () => {
  it("Ubuntu : Indexes hérité de /var/www/, accès permis sous /var/www, refusé ailleurs", () => {
    expect(access("", "/var/www/html/sauvegardes")).toMatchObject({ indexes: true, denied: false });
    expect(access("", "/srv")).toMatchObject({ indexes: false, denied: true });
  });

  it("Options -Indexes (relative) ou absolue sans Indexes : plus de liste ; la section la plus longue l'emporte", () => {
    for (const opts of ["-Indexes", "-Indexes +FollowSymLinks", "FollowSymLinks", "None"]) {
      const site = `<VirtualHost *:80>\n  <Directory /var/www/html/sauvegardes>\n    Options ${opts}\n  </Directory>\n</VirtualHost>\n`;
      expect(access(site, "/var/www/html/sauvegardes").indexes, opts).toBe(false);
      expect(access(site, "/var/www/html/sauvegardes/vieux").indexes, opts).toBe(false);
      expect(access(site, "/var/www/html").indexes, opts).toBe(true);
    }
    // Ordre des sections dans le fichier sans importance : la profondeur décide.
    const site = `<Directory "/var/www/html/sauvegardes/">\nOptions -Indexes\n</Directory>\n<Directory /var/www/html>\nOptions +Indexes\n</Directory>\n`;
    expect(access(site, "/var/www/html/sauvegardes").indexes).toBe(false);
  });

  it("mélange de formes, section à motif, section imbriquée ou inconnue : ignorés", () => {
    const site = [
      "<Directory /var/www/html/sauvegardes>",
      "  Options -Indexes FollowSymLinks",
      "</Directory>",
      "<DirectoryMatch \"^/var/www/html/sauvegardes\">",
      "  Options -Indexes",
      "</DirectoryMatch>",
      "<Directory /var/www/html/s*>",
      "  Options -Indexes",
      "</Directory>",
      "<Files site-config.bak>",
      "  Require all denied",
      "</Files>",
      "Directive Inconnue",
    ].join("\n");
    expect(access(site, "/var/www/html/sauvegardes")).toMatchObject({ indexes: true, denied: false });
  });

  it("Require all denied, Deny from all et <Location> : accès refusé", () => {
    expect(access("<Directory /var/www/html/sauvegardes>\nRequire all denied\n</Directory>", "/var/www/html/sauvegardes").denied).toBe(true);
    expect(access("<Directory /var/www/html/sauvegardes>\nOrder deny,allow\nDeny from all\n</Directory>", "/var/www/html/sauvegardes").denied).toBe(true);
    const loc = "<Location /sauvegardes>\nRequire all denied\n</Location>";
    expect(access(loc, "/var/www/html/sauvegardes", "/sauvegardes/site-config.bak").denied).toBe(true);
    expect(access(loc, "/var/www/html", "/sauvegardesX").denied).toBe(false);
    expect(access(loc, "/var/www/html", "/").denied).toBe(false);
  });

  it("commentaires, continuations et guillemets", () => {
    const site = '# Options -Indexes\n<Directory "/var/www/html">\n  Options \\\n    -Indexes\n</Directory>\n';
    expect(access(site, "/var/www/html").indexes).toBe(false);
  });

  it("Header : global ou par section, always ou non, set / append / merge / unset", () => {
    const site = [
      "<VirtualHost *:80>",
      '  Header always set X-Frame-Options "SAMEORIGIN"',
      "  Header set Content-Security-Policy \"frame-ancestors 'self'\"",
      "  <Directory /var/www/html/gestion>",
      "    Header append Cache-Control no-store",
      "  </Directory>",
      "</VirtualHost>",
    ].join("\n");
    const rules = access(site, "/var/www/html/gestion").headers;
    const ok: Record<string, string> = { "Cache-Control": "private" };
    applyHeaderRules(rules, ok, 200);
    expect(ok).toEqual({ "X-Frame-Options": "SAMEORIGIN", "Content-Security-Policy": "frame-ancestors 'self'", "Cache-Control": "private, no-store" });
    const notFound: Record<string, string> = {};
    applyHeaderRules(rules, notFound, 404);
    expect(notFound).toEqual({ "X-Frame-Options": "SAMEORIGIN" });
    expect(access(site, "/var/www/html").headers.map((h) => h.name)).toEqual(["X-Frame-Options", "Content-Security-Policy"]);

    const h: Record<string, string> = { "x-frame-options": "DENY", Vary: "Accept" };
    const more = "Header merge Vary Accept\nHeader unset X-Frame-Options\nHeader setifempty Vary Cookie\nHeader set Bad\nHeader edit Vary a b";
    applyHeaderRules(access(more, "/").headers, h, 200);
    expect(h).toEqual({ Vary: "Accept" });
  });
});
