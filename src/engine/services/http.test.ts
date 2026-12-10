import { describe, expect, it } from "vitest";
import { makeTestWorld } from "../testing/fixtures";
import { createHttpService, deriveServerHeader, parseUrl } from "./http";
import type { HttpRequest, ServiceContext } from "../world/types";

function setup() {
  const world = makeTestWorld();
  const host = world.hosts[1];
  const svc = host.services.find((s) => s.port === 80)!;
  const ctx: ServiceContext = { host, world, emit: () => {} };
  const get = (path: string, method = "GET") => {
    const req: HttpRequest = { method, path, query: {}, headers: {}, body: "", form: {} };
    return svc.handleHttp!(req, ctx);
  };
  return { host, get };
}

describe("service HTTP", () => {
  it("GET / sert index.html et les en-têtes", () => {
    const r = setup().get("/");
    expect(r.status).toBe(200);
    expect(r.body).toBe("<h1>Test</h1>");
    expect(Object.keys(r.headers)).toEqual(["Date", "Server", "Content-Length", "Content-Type"]);
    expect(r.headers.Date).toBe("Tue, 08 Dec 2026 13:32:00 GMT");
    expect(r.headers.Server).toBe("nginx/1.18.0");
    expect(r.headers["Content-Length"]).toBe("13");
    expect(r.headers["Content-Type"]).toBe("text/html; charset=UTF-8");
  });
  it("relit le fichier à chaque requête", () => {
    const { host, get } = setup();
    host.vfs.write("/var/www/html/index.html", "<h1>Corrigé</h1>");
    expect(get("/").body).toBe("<h1>Corrigé</h1>");
  });
  it("404 avec la page Apache", () => {
    const world = makeTestWorld();
    const svc = createHttpService({ version: "Apache httpd 2.4.52", serverHeader: "Apache/2.4.52 (Ubuntu)" });
    const r = svc.handleHttp!(
      { method: "GET", path: "/absent", query: {}, headers: { Host: "10.10.0.10" }, body: "", form: {} },
      { host: world.hosts[1], world, emit: () => {} },
    );
    expect(r.status).toBe(404);
    expect(r.body).toContain("<title>404 Not Found</title>");
    expect(r.body).toContain("<p>The requested URL /absent was not found on this server.</p>");
    expect(r.body).toContain("<address>Apache/2.4.52 (Ubuntu) Server at 10.10.0.10 Port 80</address>");
  });
  it("404 nginx pour la cible de test", () => {
    const r = setup().get("/absent");
    expect(r.status).toBe(404);
    expect(r.body).toBe(
      "<html>\r\n<head><title>404 Not Found</title></head>\r\n<body>\r\n<center><h1>404 Not Found</h1></center>\r\n<hr><center>nginx/1.18.0</center>\r\n</body>\r\n</html>\r\n",
    );
  });
  it("nginx : 405 sur un fichier existant avec une méthode non GET/HEAD", () => {
    const { get } = setup();
    const n = get("/index.html", "POST");
    expect(n.status).toBe(405);
    expect(n.reason).toBe("Not Allowed");
    expect(n.body).toContain("<title>405 Not Allowed</title>");
  });
  it("Apache : POST sur un fichier statique est servi (200), comme le gestionnaire par défaut", () => {
    const world = makeTestWorld();
    const svc = createHttpService({ version: "Apache httpd 2.4.52 ((Ubuntu))" });
    const a = svc.handleHttp!(
      { method: "POST", path: "/index.html", query: {}, headers: {}, body: "", form: {} },
      { host: world.hosts[1], world, emit: () => {} },
    );
    expect(a.status).toBe(200);
    expect(a.reason).toBeUndefined();
    expect(a.body).toBe("<h1>Test</h1>");
  });
  it("Server dérivé de la version nmap", () => {
    expect(deriveServerHeader("Apache httpd 2.4.52 ((Ubuntu))")).toBe("Apache/2.4.52 (Ubuntu)");
    expect(deriveServerHeader("nginx 1.18.0 (Ubuntu)")).toBe("nginx/1.18.0 (Ubuntu)");
    expect(deriveServerHeader("nginx 1.18.0")).toBe("nginx/1.18.0");
  });
  it("Content-Type selon l'extension, longueur en octets UTF-8, traversée refusée", () => {
    const { host, get } = setup();
    host.vfs.write("/var/www/html/n.txt", "é");
    host.vfs.write("/var/www/html/a.bin", "x");
    expect(get("/n.txt").headers["Content-Type"]).toBe("text/plain");
    expect(get("/n.txt").headers["Content-Length"]).toBe("2");
    expect(get("/a.bin").headers["Content-Type"]).toBe("application/octet-stream");
    expect(get("/../../etc/passwd").status).toBe(404);
  });
  it("HEAD : pas de corps, Content-Length du GET", () => {
    const r = setup().get("/", "HEAD");
    expect(r.body).toBe("");
    expect(r.headers["Content-Length"]).toBe("13");
  });
});

describe("parseUrl", () => {
  it("formes acceptées", () => {
    expect(parseUrl("10.10.0.10")).toEqual({ host: "10.10.0.10", port: 80, path: "/", query: {} });
    expect(parseUrl("http://10.10.0.10:8080/a?b=c")).toEqual({ host: "10.10.0.10", port: 8080, path: "/a", query: { b: "c" } });
  });
  it("https refusé", () => {
    expect(parseUrl("https://10.10.0.10/")).toBeNull();
  });
});

describe("service HTTP Apache configuré (apache2.conf + site)", () => {
  const APACHE2 = "<Directory /var/www/>\n\tOptions Indexes FollowSymLinks\n\tRequire all granted\n</Directory>\n";
  const SITE = "/etc/apache2/sites-enabled/000-default.conf";

  function apache(site = "") {
    const world = makeTestWorld();
    const host = world.hosts[1];
    host.vfs.mkdirp("/etc/apache2/sites-enabled");
    host.vfs.write("/etc/apache2/apache2.conf", APACHE2);
    host.vfs.write(SITE, site);
    host.vfs.mkdirp("/var/www/html/sauvegardes/anciennes");
    host.vfs.write("/var/www/html/sauvegardes/site-config.bak", "x".repeat(1234));
    host.vfs.write("/var/www/html/sauvegardes/notes.txt", "abc\n");
    host.vfs.write("/var/www/html/sauvegardes/.htaccess", "");
    const svc = createHttpService({
      version: "Apache httpd 2.4.52 ((Ubuntu))",
      apacheConfig: ["/etc/apache2/apache2.conf", SITE],
      routes: [{ method: "POST", path: "/sauvegardes/envoi.php", handle: () => ({ status: 200, headers: {}, body: "OK" }) }],
    });
    const get = (path: string, method = "GET") =>
      svc.handleHttp!(
        { method, path, query: {}, headers: { Host: "www.test.local" }, body: "", form: {} },
        { host, world, emit: () => {} },
      );
    return { host, get };
  }

  it("dossier sans index et Options Indexes : page « Index of » d'Apache 2.4", () => {
    const r = apache().get("/sauvegardes/");
    expect(r.status).toBe(200);
    expect(r.headers["Content-Type"]).toBe("text/html;charset=UTF-8");
    expect(r.body).toBe(
      [
        '<!DOCTYPE HTML PUBLIC "-//W3C//DTD HTML 3.2 Final//EN">',
        "<html>",
        " <head>",
        "  <title>Index of /sauvegardes</title>",
        " </head>",
        " <body>",
        "<h1>Index of /sauvegardes</h1>",
        "  <table>",
        '   <tr><th valign="top"><img src="/icons/blank.gif" alt="[ICO]"></th><th><a href="?C=N;O=D">Name</a></th><th><a href="?C=M;O=A">Last modified</a></th><th><a href="?C=S;O=A">Size</a></th><th><a href="?C=D;O=A">Description</a></th></tr>',
        '   <tr><th colspan="5"><hr></th></tr>',
        '<tr><td valign="top"><img src="/icons/back.gif" alt="[PARENTDIR]"></td><td><a href="/">Parent Directory</a></td><td>&nbsp;</td><td align="right">  - </td><td>&nbsp;</td></tr>',
        '<tr><td valign="top"><img src="/icons/folder.gif" alt="[DIR]"></td><td><a href="anciennes/">anciennes/</a></td><td align="right">2026-12-08 13:32  </td><td align="right">  - </td><td>&nbsp;</td></tr>',
        '<tr><td valign="top"><img src="/icons/text.gif" alt="[TXT]"></td><td><a href="notes.txt">notes.txt</a></td><td align="right">2026-12-08 13:32  </td><td align="right">  4 </td><td>&nbsp;</td></tr>',
        '<tr><td valign="top"><img src="/icons/unknown.gif" alt="[   ]"></td><td><a href="site-config.bak">site-config.bak</a></td><td align="right">2026-12-08 13:32  </td><td align="right">1.2K</td><td>&nbsp;</td></tr>',
        '   <tr><th colspan="5"><hr></th></tr>',
        "</table>",
        "<address>Apache/2.4.52 (Ubuntu) Server at www.test.local Port 80</address>",
        "</body></html>",
        "",
      ].join("\n"),
    );
    // Sous-dossier : le parent est le dossier au-dessus.
    expect(apache().get("/sauvegardes/anciennes/").body).toContain('<a href="/sauvegardes/">Parent Directory</a>');
  });

  it("Options -Indexes : 403 Forbidden d'Apache ; le fichier reste téléchargeable directement", () => {
    const { get } = apache("<VirtualHost *:80>\n<Directory /var/www/html/sauvegardes>\nOptions -Indexes\n</Directory>\n</VirtualHost>\n");
    const r = get("/sauvegardes/");
    expect(r.status).toBe(403);
    expect(r.body).toBe(
      [
        '<!DOCTYPE HTML PUBLIC "-//IETF//DTD HTML 2.0//EN">',
        "<html><head>",
        "<title>403 Forbidden</title>",
        "</head><body>",
        "<h1>Forbidden</h1>",
        "<p>You don't have permission to access this resource.</p>",
        "<hr>",
        "<address>Apache/2.4.52 (Ubuntu) Server at www.test.local Port 80</address>",
        "</body></html>",
        "",
      ].join("\n"),
    );
    expect(get("/sauvegardes/site-config.bak").status).toBe(200);
    // Un dossier avec index.html est servi normalement.
    expect(get("/").body).toBe("<h1>Test</h1>");
  });

  it("Require all denied : 403 pour les fichiers, les dossiers et les routes, même absents", () => {
    const { get } = apache("<Directory /var/www/html/sauvegardes>\nRequire all denied\n</Directory>\n");
    expect(get("/sauvegardes/site-config.bak").status).toBe(403);
    expect(get("/sauvegardes").status).toBe(403);
    expect(get("/sauvegardes/absent").status).toBe(403);
    expect(get("/sauvegardes/envoi.php", "POST").status).toBe(403);
    expect(get("/index.html").status).toBe(200);
  });

  it("Header : ajouté aux réponses (always aussi aux erreurs), relu à chaque requête", () => {
    const { host, get } = apache('Header always set X-Frame-Options "DENY"\nHeader set X-Test "1"\n');
    expect(get("/").headers).toMatchObject({ "X-Frame-Options": "DENY", "X-Test": "1" });
    expect(get("/absent").headers["X-Frame-Options"]).toBe("DENY");
    expect(get("/absent").headers["X-Test"]).toBeUndefined();
    expect(get("/sauvegardes/envoi.php", "POST").headers["X-Frame-Options"]).toBe("DENY");
    host.vfs.write(SITE, "");
    expect(get("/").headers["X-Frame-Options"]).toBeUndefined();
  });

  it("sans configuration Apache déclarée : dossier sans index → 404 (comportement par défaut)", () => {
    const world = makeTestWorld();
    world.hosts[1].vfs.mkdirp("/var/www/html/vide");
    const svc = createHttpService({ version: "Apache httpd 2.4.52 ((Ubuntu))" });
    const r = svc.handleHttp!(
      { method: "GET", path: "/vide/", query: {}, headers: {}, body: "", form: {} },
      { host: world.hosts[1], world, emit: () => {} },
    );
    expect(r.status).toBe(404);
  });
});
