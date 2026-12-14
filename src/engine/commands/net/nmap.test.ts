import { describe, expect, it } from "vitest";
import { expectQuick } from "../../testing/timing";
import { makeSession } from "../../testing/fixtures";

describe("nmap", () => {
  it("scan par défaut d'une IP", () => {
    const s = makeSession();
    const r = s.execute("nmap 10.10.0.10");
    expect(r.exitCode).toBe(0);
    const o = r.stdout;
    expect(o).toContain("Starting Nmap 7.94SVN ( https://nmap.org ) at 2026-12-08 13:32 UTC");
    expect(o).toContain("Nmap scan report for web01.test.local (10.10.0.10)");
    expect(o).toMatch(/Host is up \(0\.\d+s latency\)\./);
    expect(o).toContain("Not shown: 998 closed tcp ports (reset)");
    expect(o).toContain("PORT   STATE SERVICE\n");
    expect(o).toContain("22/tcp open  ssh\n");
    expect(o).toContain("80/tcp open  http\n");
    expect(o).toContain("Nmap done: 1 IP address (1 host up) scanned in ");
    expect(o).toMatch(/scanned in \d+\.\d\d seconds/);
    expect(s.events.some((e) => e.type === "host_discovered" && e.host === "10.10.0.10")).toBe(true);
    const ports = s.events.all().filter((e) => e.type === "port_discovered");
    expect(ports).toEqual([
      { type: "port_discovered", host: "10.10.0.10", port: 22 },
      { type: "port_discovered", host: "10.10.0.10", port: 80 },
    ]);
  });
  it("par nom d'hôte", () => {
    expect(makeSession().execute("nmap web01.test.local").stdout).toContain("22/tcp open  ssh");
  });
  it("-sV affiche les versions", () => {
    const o = makeSession().execute("nmap -sV 10.10.0.10").stdout;
    expect(o).toContain("PORT   STATE SERVICE VERSION\n");
    expect(o).toContain("22/tcp open  ssh     OpenSSH 8.9p1\n");
    expect(o).toContain("80/tcp open  http    nginx 1.18.0\n");
    expect(o).toContain("Service Info: OS: Linux; CPE: cpe:/o:linux:linux_kernel");
    expect(o).toContain("Service detection performed. Please report any incorrect results at https://nmap.org/submit/ .");
  });
  it("-p 80", () => {
    const o = makeSession().execute("nmap -p 80 10.10.0.10").stdout;
    expect(o).toContain("80/tcp open  http");
    expect(o).not.toContain("22/tcp");
    expect(o).not.toContain("Not shown");
  });
  it("-p80 collé", () => {
    expect(makeSession().execute("nmap -p80 10.10.0.10").stdout).toContain("80/tcp open  http");
  });
  it("port fermé listé", () => {
    const o = makeSession().execute("nmap -p 8080 10.10.0.10").stdout;
    expect(o).toContain("8080/tcp closed http-proxy");
    expect(o).not.toContain("Not shown");
  });
  it("alignement avec ouvert et fermé", () => {
    const o = makeSession().execute("nmap -p 80,8080 10.10.0.10").stdout;
    expect(o).toContain("PORT     STATE  SERVICE\n");
    expect(o).toContain("80/tcp   open   http\n");
    expect(o).toContain("8080/tcp closed http-proxy\n");
  });
  it("-p invalide", () => {
    const r = makeSession().execute("nmap -p abc 10.10.0.10");
    expect(r.stderr).toContain("Your port specifications are illegal.");
    expect(r.exitCode).toBe(1);
  });
  it("CIDR /24", () => {
    const s = makeSession();
    const o = s.execute("nmap 10.10.0.0/24").stdout;
    expect(o).toContain("Nmap scan report for kali (10.10.0.2)");
    expect(o).toContain("Nmap scan report for web01.test.local (10.10.0.10)");
    expect(o).toContain("Nmap done: 256 IP addresses (2 hosts up)");
    expect(s.events.all().filter((e) => e.type === "host_discovered")).toHaveLength(2);
  });
  it("-sn sur le /24", () => {
    const o = makeSession().execute("nmap -sn 10.10.0.0/24").stdout;
    expect(o.match(/Host is up/g)).toHaveLength(2);
    expect(o).not.toContain("PORT");
    expect(o).toContain("Nmap done: 256 IP addresses (2 hosts up)");
  });
  it("-sn n'émet pas port_discovered", () => {
    const s = makeSession();
    s.execute("nmap -sn 10.10.0.10");
    expect(s.events.some((e) => e.type === "port_discovered")).toBe(false);
  });
  it("masque autre que /24", () => {
    expect(makeSession().execute("nmap 10.10.0.0/16").exitCode).toBe(2);
  });
  it("hôte absent", () => {
    const o = makeSession().execute("nmap 10.10.0.99").stdout;
    expect(o).toContain("Note: Host seems down. If it is really up, but blocking our ping probes, try -Pn");
    expect(o).toContain("Nmap done: 1 IP address (0 hosts up) scanned in ");
  });
  it("-Pn sur hôte absent", () => {
    const s = makeSession();
    const o = s.execute("nmap -Pn 10.10.0.99").stdout;
    expect(o).toContain("All 1000 scanned ports on 10.10.0.99 are in ignored states.");
    expect(o).toContain("Not shown: 1000 filtered tcp ports (no-response)");
    expect(s.events.some((e) => e.type === "host_discovered")).toBe(false);
  });
  it("hôte sans service ouvert", () => {
    const o = makeSession().execute("nmap 10.10.0.2").stdout;
    expect(o).toContain("All 1000 scanned ports on kali (10.10.0.2) are in ignored states.");
    expect(o).toContain("Not shown: 1000 closed tcp ports (reset)");
  });
  it("nom inconnu", () => {
    const r = makeSession().execute("nmap inconnu");
    expect(r.stderr).toContain('Failed to resolve "inconnu".');
    expect(r.stderr).toContain("WARNING: No targets were specified, so 0 hosts scanned.");
    expect(r.stdout).toContain("Nmap done: 0 IP addresses (0 hosts up) scanned in 0.03 seconds");
    expect(r.exitCode).toBe(0);
  });
  it("option non simulée", () => {
    expect(makeSession().execute("nmap -O 10.10.0.10")).toMatchObject({
      stderr: "nmap: option '-O' non simulée dans CyberLab. Tape « man nmap » pour les options disponibles.",
      exitCode: 2,
    });
  });
  it("-v ignoré", () => {
    expect(makeSession().execute("nmap -v 10.10.0.10").exitCode).toBe(0);
  });
  it("usage sans cible", () => {
    const r = makeSession().execute("nmap");
    expect(r.stdout).toContain("Usage: nmap");
    expect(r.stdout.trimEnd().endsWith("(CyberLab) Tape « man nmap » pour l'aide en français.")).toBe(true);
  });
  it("mise en page : pas de ligne vide après Starting, rapports séparés par une ligne vide", () => {
    const lines = makeSession().execute("nmap 10.10.0.0/24").stdout.split("\n");
    expect(lines[0]).toMatch(/^Starting Nmap/);
    expect(lines[1]).toBe("Nmap scan report for kali (10.10.0.2)");
    const done = lines.findIndex((l) => l.startsWith("Nmap done"));
    expect(lines[done - 1]).toBe("");
    expect(lines[done - 2]).not.toBe("");
  });
  it("mise en page -sn : aucune ligne vide", () => {
    const o = makeSession().execute("nmap -sn 10.10.0.0/24").stdout;
    expect(o.trimEnd()).not.toContain("\n\n");
    expect(o.split("\n")[1]).toBe("Nmap scan report for kali (10.10.0.2)");
  });
  it("déterministe", () => {
    expect(makeSession().execute("nmap -sV 10.10.0.0/24").stdout).toBe(makeSession().execute("nmap -sV 10.10.0.0/24").stdout);
  });

  it("2000 scans -p- d'un /24 restent rapides", () => {
    const s = makeSession();
    const first = s.execute("nmap -p- 10.10.0.0/24");
    const t = performance.now();
    for (let i = 0; i < 2000; i++) s.execute("nmap -p- 10.10.0.0/24");
    expectQuick(performance.now() - t, 1000);
    expect(first.stdout).toContain("Not shown: 65533 closed tcp ports (reset)");
  });
});
