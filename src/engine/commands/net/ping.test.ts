import { describe, expect, it } from "vitest";
import { makeSession } from "../../testing/fixtures";

describe("ping", () => {
  it("-c 2 vers une IP joignable", () => {
    const s = makeSession();
    const r = s.execute("ping -c 2 10.10.0.10");
    expect(r.exitCode).toBe(0);
    expect(r.stdout).toContain("PING 10.10.0.10 (10.10.0.10) 56(84) bytes of data.");
    expect(r.stdout.match(/64 bytes from 10\.10\.0\.10: icmp_seq=\d ttl=64 time=/g)).toHaveLength(2);
    expect(r.stdout).toContain("--- 10.10.0.10 ping statistics ---");
    expect(r.stdout).toContain("2 packets transmitted, 2 received, 0% packet loss");
    expect(r.stdout).toContain("rtt min/avg/max/mdev = ");
    expect(s.events.some((e) => e.type === "host_discovered" && e.host === "10.10.0.10")).toBe(true);
  });
  it("par nom d'hôte", () => {
    const r = makeSession().execute("ping -c 1 web01.test.local");
    expect(r.stdout).toContain("PING web01.test.local (10.10.0.10) 56(84) bytes of data.");
    expect(r.stdout).toContain("64 bytes from web01.test.local (10.10.0.10): icmp_seq=1 ttl=64 time=");
  });
  it("événement ping_sent pour chaque ping, que la machine réponde ou non ; aucun pour un nom inconnu", () => {
    const s = makeSession();
    s.execute("ping -c 1 web01.test.local; ping -c 1 10.10.0.99; ping -c 1 inconnu");
    expect(s.events.all().filter((e) => e.type === "ping_sent")).toEqual([
      { type: "ping_sent", host: "10.10.0.10", replied: true },
      { type: "ping_sent", host: "10.10.0.99", replied: false },
    ]);
  });
  it("4 paquets par défaut", () => {
    expect(makeSession().execute("ping 10.10.0.10").stdout).toContain("4 packets transmitted, 4 received, 0% packet loss");
  });
  it("hôte injoignable", () => {
    const s = makeSession();
    const r = s.execute("ping 10.10.0.99");
    expect(r.stdout).toContain("4 packets transmitted, 0 received, 100% packet loss");
    expect(r.exitCode).toBe(1);
    expect(s.events.some((e) => e.type === "host_discovered")).toBe(false);
  });
  it("hôte éteint", () => {
    const s = makeSession();
    s.world.hosts[1].up = false;
    const r = s.execute("ping -c 1 10.10.0.10");
    expect(r.stdout).toContain("1 packets transmitted, 0 received, 100% packet loss");
    expect(r.exitCode).toBe(1);
  });
  it("nom inconnu", () => {
    expect(makeSession().execute("ping inconnu")).toMatchObject({
      stderr: "ping: inconnu: Name or service not known",
      exitCode: 2,
    });
  });
  it("sans destination", () => {
    expect(makeSession().execute("ping")).toMatchObject({
      stderr: "ping: usage error: Destination address required",
      exitCode: 2,
    });
  });
  it("-c invalide", () => {
    expect(makeSession().execute("ping -c x 10.10.0.10")).toMatchObject({
      stderr: "ping: invalid argument: 'x'",
      exitCode: 2,
    });
  });
  it("option non simulée", () => {
    expect(makeSession().execute("ping -f 10.10.0.10")).toMatchObject({
      stderr: "ping: option '-f' non simulée dans CyberLab. Tape « man ping » pour les options disponibles.",
      exitCode: 2,
    });
  });
  it("est déterministe", () => {
    expect(makeSession().execute("ping -c 3 10.10.0.10").stdout).toBe(makeSession().execute("ping -c 3 10.10.0.10").stdout);
  });
  it("-c au-delà de 100 est refusé (pas de RangeError ni de gel)", () => {
    const s = makeSession();
    expect(s.execute("ping -c 200000 10.10.0.10 | tail -n 1")).toMatchObject({
      stdout: "",
      stderr: "ping: (CyberLab) -c limité à 100 paquets dans le simulateur.",
    });
    expect(s.execute("ping -c 101 10.10.0.10")).toMatchObject({
      stderr: "ping: (CyberLab) -c limité à 100 paquets dans le simulateur.",
      exitCode: 2,
    });
    expect(s.execute("ping -c 100 10.10.0.10").stdout).toContain("100 packets transmitted, 100 received");
  });
});
