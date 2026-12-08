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
