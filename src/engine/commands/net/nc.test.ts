import { describe, expect, it } from "vitest";
import { makeSession } from "../../testing/fixtures";

// Cible de test : 10.10.0.10 (web01.test.local), ssh sur 22 (OpenSSH 8.9p1), http sur 80.

describe("nc", () => {
  it("-nv sur un port ouvert : ligne verbeuse puis bannière, événement port_discovered", () => {
    const s = makeSession();
    const r = s.execute("nc -nv 10.10.0.10 22");
    expect(r).toMatchObject({ stdout: "SSH-2.0-OpenSSH_8.9p1\n", stderr: "(UNKNOWN) [10.10.0.10] 22 (ssh) open", exitCode: 0 });
    expect(s.events.all()).toContainEqual({ type: "port_discovered", host: "10.10.0.10", port: 22 });
    expect(s.prompt()).toBe("recrue@kali:~$ ");
  });

  it("sans option : la bannière seule ; sans -n : nom de l'hôte", () => {
    const s = makeSession();
    expect(s.execute("nc 10.10.0.10 22")).toMatchObject({ stdout: "SSH-2.0-OpenSSH_8.9p1\n", stderr: "", exitCode: 0 });
    expect(s.execute("nc -v 10.10.0.10 22").stderr).toBe("web01.test.local [10.10.0.10] 22 (ssh) open");
    expect(s.execute("nc -v web01.test.local 22").stderr).toBe("web01.test.local [10.10.0.10] 22 (ssh) open");
  });

  it("port fermé", () => {
    const s = makeSession();
    expect(s.execute("nc -nv 10.10.0.10 8080")).toMatchObject({
      stdout: "",
      stderr: "(UNKNOWN) [10.10.0.10] 8080 (http-alt) : Connection refused",
      exitCode: 1,
    });
    expect(s.execute("nc 10.10.0.10 8080")).toMatchObject({ stdout: "", stderr: "", exitCode: 1 });
    expect(s.execute("nc -nv 10.10.0.10 24").stderr).toBe("(UNKNOWN) [10.10.0.10] 24 (?) : Connection refused");
  });

  it("service sans bannière : connexion ouverte puis note CyberLab", () => {
    const s = makeSession();
    const r = s.execute("nc -nv 10.10.0.10 80");
    expect(r.stdout).toBe("");
    expect(r.stderr).toBe(
      "(UNKNOWN) [10.10.0.10] 80 (http) open\n(CyberLab) la saisie interactive après la connexion n'est pas simulée : envoie les données par un tube (echo … | nc).",
    );
  });

  it("données reçues par un tube : requête HTTP brute", () => {
    const s = makeSession();
    const r = s.execute("echo 'GET /login HTTP/1.0' | nc 10.10.0.10 80");
    // `echo` n'ajoute qu'un retour à la ligne : la requête n'est pas terminée, le serveur ne répond pas.
    expect(r.stdout).toBe("");
    expect(r.exitCode).toBe(0);
  });

  it("-zv : balayage d'une plage, ports en ordre décroissant", () => {
    const s = makeSession();
    const r = s.execute("nc -zv 10.10.0.10 20-25");
    expect(r.stdout).toBe("");
    expect(r.stderr).toBe(
      [
        "web01.test.local [10.10.0.10] 25 (smtp) : Connection refused",
        "web01.test.local [10.10.0.10] 24 (?) : Connection refused",
        "web01.test.local [10.10.0.10] 23 (telnet) : Connection refused",
        "web01.test.local [10.10.0.10] 22 (ssh) open",
        "web01.test.local [10.10.0.10] 21 (ftp) : Connection refused",
        "web01.test.local [10.10.0.10] 20 (ftp-data) : Connection refused",
      ].join("\n"),
    );
    expect(r.exitCode).toBe(0);
    expect(s.events.all().filter((e) => e.type === "port_discovered")).toEqual([{ type: "port_discovered", host: "10.10.0.10", port: 22 }]);
    expect(s.execute("nc -nz 10.10.0.10 20-21")).toMatchObject({ stdout: "", stderr: "", exitCode: 1 });
    expect(s.execute("nc -nzv 10.10.0.10 80 22").stderr).toBe("(UNKNOWN) [10.10.0.10] 80 (http) open\n(UNKNOWN) [10.10.0.10] 22 (ssh) open");
  });

  it("-z sur toute la plage : borné et sans bannière", () => {
    const s = makeSession();
    const r = s.execute("nc -nz 10.10.0.10 1-65535");
    expect(r).toMatchObject({ stdout: "", stderr: "", exitCode: 0 });
    expect(s.events.all().filter((e) => e.type === "port_discovered").map((e) => (e.type === "port_discovered" ? e.port : 0))).toEqual([80, 22]);
  });

  it("hôte injoignable ou inconnu", () => {
    const s = makeSession();
    expect(s.execute("nc -nv 10.10.0.99 22")).toMatchObject({ stderr: "(UNKNOWN) [10.10.0.99] 22 (ssh) : No route to host", exitCode: 1 });
    expect(s.execute("nc -v inconnu 22")).toMatchObject({ stderr: "inconnu: forward host lookup failed: Unknown host", exitCode: 1 });
    expect(s.execute("nc -n web01.test.local 22")).toMatchObject({ stderr: "Can't parse web01.test.local as an IP address", exitCode: 1 });
  });

  it("arguments invalides et options non simulées", () => {
    const s = makeSession();
    expect(s.execute("nc -l 4444").stderr).toContain("option '-l' non simulée");
    expect(s.execute("nc -e /bin/sh 10.10.0.10 22").stderr).toContain("option '-e' non simulée");
    expect(s.execute("nc 10.10.0.10")).toMatchObject({ stderr: "no port[s] to connect to", exitCode: 1 });
    expect(s.execute("nc 10.10.0.10 99999")).toMatchObject({ stderr: "invalid port 99999", exitCode: 1 });
    expect(s.execute("nc 10.10.0.10 20-25").stderr).toContain("(CyberLab)");
    expect(s.execute("nc").stderr).toContain("usage");
    expect(s.execute("nc -w 2 -nv 10.10.0.10 22").exitCode).toBe(0);
  });
});
