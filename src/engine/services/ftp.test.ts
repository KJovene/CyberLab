import { describe, expect, it } from "vitest";
import { makeFtpWorld } from "../testing/fixtures";
import type { Host } from "../world/types";
import { Vfs } from "../world/vfs";
import { createFtpService, ftpBanner, ftpChdir, ftpdConfig, ftpList, ftpLogin, ftpRetrieve, ftpUserCheck } from "./ftp";

function host(conf: string | null, extra: Record<string, string> = {}): Host {
  const files = { ...(conf === null ? {} : { "/etc/vsftpd.conf": conf }), ...extra };
  return {
    ip: "10.10.9.9",
    hostname: "h.test",
    os: "Ubuntu 22.04",
    up: true,
    vfs: Vfs.fromRecord(files),
    services: [],
    accounts: [{ user: "admin", password: "pw" }, { user: "root", password: "toor" }, { user: "nodir", password: "x" }],
  };
}

describe("ftpdConfig", () => {
  it("défauts de vsftpd sans fichier", () => {
    expect(ftpdConfig(host(null))).toEqual({ anonymousEnable: true, anonRoot: "/srv/ftp", localEnable: false });
  });

  it("lit les directives (booléens insensibles à la casse, commentaires, dernière valeur retenue)", () => {
    const cfg = ftpdConfig(
      host(["# anonymous_enable=YES", "anonymous_enable=NO", "Local_enable=yes", "local_enable=Yes", "anon_root=/var/ftp/", "anonymous_enable=no"].join("\n")),
    );
    // Les noms de directive sont en minuscules : « Local_enable » est ignoré.
    expect(cfg).toEqual({ anonymousEnable: false, anonRoot: "/var/ftp", localEnable: true });
  });

  it("une ligne invalide est ignorée (défaut, ou ligne valide précédente)", () => {
    expect(ftpdConfig(host("anonymous_enable=peut-etre\nlocal_enable=2\nanon_root=relatif\nn'importe quoi\n"))).toEqual(
      ftpdConfig(host(null)),
    );
    expect(ftpdConfig(host("anonymous_enable=NO\nanonymous_enable=bof\n")).anonymousEnable).toBe(false);
  });

  it("toléré : espaces autour du =", () => {
    expect(ftpdConfig(host("anonymous_enable = NO\n")).anonymousEnable).toBe(false);
  });
});

describe("connexion", () => {
  it("anonyme : anonymous ou ftp, n'importe quel mot de passe ; refusé si anonymous_enable=NO", () => {
    const open = host("anonymous_enable=YES\n");
    expect(ftpLogin(open, "anonymous", "")).toEqual({ anonymous: true, user: "anonymous", root: "/srv/ftp", start: "/" });
    expect(ftpLogin(open, "ftp", "x@y")).toMatchObject({ anonymous: true });
    expect(ftpLogin(open, "Anonymous", "x")).toBeNull();
    const closed = host("anonymous_enable=NO\n");
    expect(ftpLogin(closed, "anonymous", "x")).toBeNull();
    expect(ftpUserCheck(closed, "anonymous")).toBe("denied");
  });

  it("compte local : local_enable, mot de passe, jamais root ni mot de passe vide", () => {
    const h = host("local_enable=YES\n");
    expect(ftpLogin(h, "admin", "pw")).toEqual({ anonymous: false, user: "admin", root: "/", start: "/home/admin" });
    expect(ftpLogin(h, "admin", "faux")).toBeNull();
    expect(ftpLogin(h, "inconnu", "pw")).toBeNull();
    expect(ftpLogin(h, "root", "toor")).toBeNull();
    expect(ftpLogin(host("local_enable=NO\n"), "admin", "pw")).toBeNull();
    h.accounts.push({ user: "vide", password: "" });
    expect(ftpLogin(h, "vide", "")).toBeNull();
  });

  it("réponse à USER : anonymous-only sans local_enable quand les anonymes sont permis", () => {
    expect(ftpUserCheck(host("anonymous_enable=YES\n"), "admin")).toBe("anonymous-only");
    expect(ftpUserCheck(host("anonymous_enable=YES\nlocal_enable=YES\n"), "admin")).toBe("password");
    // Pas de révélation des comptes : mot de passe demandé même pour un nom inconnu.
    expect(ftpUserCheck(host("anonymous_enable=NO\n"), "inconnu")).toBe("password");
  });
});

describe("listing, cd, retrieve", () => {
  const world = makeFtpWorld();
  const h = world.hosts[2];
  const anon = ftpLogin(h, "anonymous", "")!;
  const now = new Date("2026-12-01T10:12:00Z");

  it("format vsftpd, fichiers cachés avec -a, dossiers", () => {
    expect(ftpList(h, anon, "/", undefined, false, now)).toEqual([
      "-rw-r--r--    1 ftp      ftp           412 Dec 01 10:12 notes.txt",
      "drwxr-xr-x    2 ftp      ftp          4096 Dec 01 10:12 pub",
    ]);
    const all = ftpList(h, anon, "/", undefined, true, now)!;
    expect(all.map((l) => l.split(" ").pop())).toEqual([".", "..", ".cache", "notes.txt", "pub"]);
    expect(ftpList(h, anon, "/", "notes.txt", false, now)).toHaveLength(1);
    expect(ftpList(h, anon, "/", "nope", false, now)).toBeNull();
  });

  it("l'anonyme est enfermé dans anon_root", () => {
    expect(ftpChdir(h, anon, "/", "pub")).toBe("/pub");
    expect(ftpChdir(h, anon, "/pub", "../..")).toBe("/");
    expect(ftpChdir(h, anon, "/", "/etc")).toBeNull();
    expect(ftpChdir(h, anon, "/", "notes.txt")).toBeNull();
    expect(ftpRetrieve(h, anon, "/", "/etc/secret.conf")).toBeNull();
    expect(ftpRetrieve(h, anon, "/", "../../etc/secret.conf")).toBeNull();
    expect(ftpRetrieve(h, anon, "/pub", "readme.txt")).toEqual({ content: "Bienvenue\n", real: "/srv/ftp/pub/readme.txt" });
  });

  it("bannière et service", () => {
    expect(ftpBanner(createFtpService())).toBe("220 (vsFTPd 3.0.5)");
    expect(createFtpService()).toMatchObject({ port: 21, name: "ftp", version: "vsftpd 3.0.5" });
  });
});
