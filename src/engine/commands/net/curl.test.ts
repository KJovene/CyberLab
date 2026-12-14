import { describe, expect, it } from "vitest";
import { makeSession, makeTestWorld } from "../../testing/fixtures";
import { createHttpService } from "../../services/http";
import type { HttpRequest } from "../../world/types";

describe("curl", () => {
  it("bouclage : localhost et 127.0.0.1 désignent la machine où tourne curl", () => {
    const world = makeTestWorld();
    world.attacker.services = [
      createHttpService({ port: 8080, version: "nginx 1.18.0", routes: [{ method: "GET", path: "/", handle: (_r, ctx) => ({ status: 200, headers: {}, body: `ici ${ctx.host.hostname}\n` }) }] }),
    ];
    const s = makeSession(world);
    for (const url of ["localhost:8080", "http://localhost:8080/", "127.0.0.1:8080", "http://127.0.1.1:8080/"]) {
      expect(s.execute(`curl ${url}`), url).toMatchObject({ stdout: "ici kali\n", exitCode: 0 });
    }
    // Événement de la machine elle-même (requêtes identiques fusionnées, P7-R9).
    expect(s.events.all().filter((e) => e.type === "http_request")).toEqual([{ type: "http_request", host: "10.10.0.2", port: 8080, method: "GET", path: "/", status: 200 }]);
    // Rien n'écoute sur le port 80 de la machine elle-même.
    expect(s.execute("curl localhost")).toMatchObject({ stderr: "curl: (7) Failed to connect to localhost port 80 after 0 ms: Couldn't connect to server", exitCode: 7 });
  });

  it("affiche le corps et émet http_request", () => {
    const s = makeSession();
    const r = s.execute("curl http://10.10.0.10/");
    expect(r.stdout).toBe("<h1>Test</h1>");
    expect(r.exitCode).toBe(0);
    expect(s.events.some((e) => e.type === "http_request" && e.host === "10.10.0.10" && e.port === 80 && e.method === "GET" && e.path === "/" && e.status === 200)).toBe(true);
  });
  it("-i : statut, en-têtes, ligne vide, corps", () => {
    const r = makeSession().execute("curl -i 10.10.0.10");
    expect(r.stdout.startsWith("HTTP/1.1 200 OK\r\nDate: Tue, 08 Dec 2026 13:32:00 GMT\r\nServer: nginx/1.18.0\r\n")).toBe(true);
    expect(r.stdout.endsWith("\r\n\r\n<h1>Test</h1>")).toBe(true);
  });
  it("-I : en-têtes seuls (HEAD)", () => {
    const s = makeSession();
    const r = s.execute("curl -I 10.10.0.10");
    expect(r.stdout.startsWith("HTTP/1.1 200 OK\r\n")).toBe(true);
    expect(r.stdout.endsWith("\r\n\r\n")).toBe(true);
    expect(r.stdout).toContain("Content-Length: 13");
    expect(r.stdout).not.toContain("<h1>");
    expect(s.events.some((e) => e.type === "http_request" && e.method === "HEAD")).toBe(true);
  });
  it("POST de formulaire : -X POST -d, et -d seul implique POST", () => {
    const s = makeSession();
    expect(s.execute('curl -X POST -d "user=admin&pass=admin" http://10.10.0.10/login').stdout).toBe("OK");
    const r = s.execute("curl -d user=a -d pass=b http://10.10.0.10/login");
    expect(r).toMatchObject({ stdout: "Unauthorized", exitCode: 0 });
    expect(s.events.some((e) => e.type === "http_request" && e.method === "POST" && e.status === 401)).toBe(true);
  });
  it("la route reçoit form décodé, en-têtes et query", () => {
    const world = makeTestWorld();
    let seen: HttpRequest | undefined;
    world.hosts[1].services = [
      createHttpService({
        version: "nginx 1.18.0",
        routes: [{ method: "POST", path: "/x", handle: (req) => ((seen = req), { status: 200, headers: {}, body: "" }) }],
      }),
    ];
    const s = makeSession(world);
    s.execute('curl -H "X-Test: 1" -d "n=a+b%21&k=v" "http://10.10.0.10/x?q=1"');
    expect(seen?.form).toEqual({ n: "a b!", k: "v" });
    expect(seen?.query).toEqual({ q: "1" });
    expect(seen?.headers["X-Test"]).toBe("1");
    expect(seen?.method).toBe("POST");
  });
  it("-s accepté ; -L suit les redirections", () => {
    const world = makeTestWorld();
    world.hosts[1].services = [
      createHttpService({
        version: "nginx 1.18.0",
        routes: [
          { method: "GET", path: "/old", handle: () => ({ status: 301, headers: { Location: "/new" }, body: "moved" }) },
          { method: "GET", path: "/new", handle: () => ({ status: 200, headers: {}, body: "arrivé" }) },
          { method: "GET", path: "/loop", handle: () => ({ status: 302, headers: { Location: "/loop" }, body: "" }) },
        ],
      }),
    ];
    const s = makeSession(world);
    expect(s.execute("curl -s http://10.10.0.10/old").stdout).toBe("moved");
    expect(s.execute("curl -sL http://10.10.0.10/old").stdout).toBe("arrivé");
    expect(s.events.all().filter((e) => e.type === "http_request" && e.path === "/new")).toHaveLength(1);
    expect(s.execute("curl -L http://10.10.0.10/loop")).toMatchObject({ exitCode: 47 });
  });
  it("nginx : méthode non permise sur un fichier statique : 405 Not Allowed", () => {
    const r = makeSession().execute("curl -i -d x http://10.10.0.10/index.html");
    expect(r.stdout.startsWith("HTTP/1.1 405 Not Allowed\r\n")).toBe(true);
    expect(r.stdout).toContain("405 Not Allowed");
  });
  it("erreurs réseau", () => {
    const s = makeSession();
    expect(s.execute("curl http://inconnu/")).toMatchObject({ stderr: "curl: (6) Could not resolve host: inconnu", exitCode: 6 });
    expect(s.execute("curl http://10.10.0.10:8080/")).toMatchObject({
      stderr: "curl: (7) Failed to connect to 10.10.0.10 port 8080 after 0 ms: Couldn't connect to server",
      exitCode: 7,
    });
    const https = s.execute("curl https://10.10.0.10/");
    expect(https.stderr).toContain("HTTPS non simulé dans cette mission");
    expect(https.exitCode).toBe(1);
    s.world.hosts[1].up = false;
    expect(s.execute("curl 10.10.0.10/").exitCode).toBe(7);
  });
  it("sans URL et option non simulée", () => {
    const s = makeSession();
    expect(s.execute("curl")).toMatchObject({ stderr: "curl: try 'curl --help' or 'curl --manual' for more information", exitCode: 2 });
    expect(s.execute("curl -o f http://10.10.0.10/")).toMatchObject({ exitCode: 2 });
    expect(s.execute("curl -o f http://10.10.0.10/").stderr).toContain("option '-o' non simulée");
  });
});
