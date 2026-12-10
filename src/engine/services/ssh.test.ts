import { describe, expect, it } from "vitest";
import { makeSshWorld, TEST_PRIVATE_KEY } from "../testing/fixtures";
import type { Host } from "../world/types";
import { Vfs } from "../world/vfs";
import {
  accountHome,
  hostKeyFingerprint,
  isPrivateKey,
  sshAuthMethods,
  sshdConfig,
  sshKeyLogin,
  sshMotd,
  sshPasswordLogin,
  sshPublicKey,
} from "./ssh";

function host(files: Record<string, string>, accounts = [{ user: "admin", password: "pw" }], os = "Ubuntu 22.04"): Host {
  return { ip: "10.10.9.9", hostname: "h.test", os, up: true, vfs: Vfs.fromRecord(files), services: [], accounts };
}

describe("sshdConfig", () => {
  it("valeurs par défaut d'OpenSSH sans fichier", () => {
    expect(sshdConfig(host({}))).toEqual({
      passwordAuthentication: true,
      pubkeyAuthentication: true,
      permitRootLogin: "prohibit-password",
      permitEmptyPasswords: false,
    });
  });

  it("lit les mots-clés (casse indifférente, commentaires, `=`, première valeur retenue)", () => {
    const cfg = sshdConfig(
      host({
        "/etc/ssh/sshd_config": [
          "# PasswordAuthentication yes",
          "passwordauthentication   NO   # commentaire",
          "PasswordAuthentication yes",
          "PermitRootLogin=yes",
          "PubkeyAuthentication no",
          "UsePAM yes",
        ].join("\n"),
      }),
    );
    expect(cfg).toMatchObject({ passwordAuthentication: false, permitRootLogin: "yes", pubkeyAuthentication: false });
  });

  it("without-password est un alias de prohibit-password ; une valeur invalide est ignorée (valeur par défaut)", () => {
    expect(sshdConfig(host({ "/etc/ssh/sshd_config": "PermitRootLogin without-password\n" })).permitRootLogin).toBe(
      "prohibit-password",
    );
    expect(sshdConfig(host({ "/etc/ssh/sshd_config": "PasswordAuthentication peut-etre\nPermitRootLogin parfois\n" }))).toEqual(
      sshdConfig(host({})),
    );
    // La ligne invalide est ignorée : une ligne valide qui suit s'applique.
    expect(sshdConfig(host({ "/etc/ssh/sshd_config": "PasswordAuthentication oui\nPasswordAuthentication no\n" })).passwordAuthentication).toBe(
      false,
    );
  });

  it("ignore la suite d'un bloc Match", () => {
    const cfg = sshdConfig(host({ "/etc/ssh/sshd_config": "Match User invite\n  PasswordAuthentication no\n" }));
    expect(cfg.passwordAuthentication).toBe(true);
  });

  it("méthodes annoncées", () => {
    expect(sshAuthMethods({ passwordAuthentication: true, pubkeyAuthentication: true, permitRootLogin: "no", permitEmptyPasswords: false })).toBe(
      "publickey,password",
    );
    expect(sshAuthMethods({ passwordAuthentication: false, pubkeyAuthentication: true, permitRootLogin: "no", permitEmptyPasswords: false })).toBe(
      "publickey",
    );
  });
});

describe("authentification", () => {
  it("mot de passe : compte, mot de passe, PasswordAuthentication", () => {
    const h = host({});
    expect(sshPasswordLogin(h, "admin", "pw")).toBe(true);
    expect(sshPasswordLogin(h, "admin", "PW")).toBe(false);
    expect(sshPasswordLogin(h, "inconnu", "pw")).toBe(false);
    expect(sshPasswordLogin(host({ "/etc/ssh/sshd_config": "PasswordAuthentication no" }), "admin", "pw")).toBe(false);
  });

  it("root : refusé par mot de passe sauf PermitRootLogin yes", () => {
    const accounts = [{ user: "root", password: "toor" }];
    expect(sshPasswordLogin(host({}, accounts), "root", "toor")).toBe(false);
    expect(sshPasswordLogin(host({ "/etc/ssh/sshd_config": "PermitRootLogin yes" }, accounts), "root", "toor")).toBe(true);
  });

  it("mot de passe vide refusé sauf PermitEmptyPasswords yes", () => {
    const accounts = [{ user: "invite", password: "" }];
    expect(sshPasswordLogin(host({}, accounts), "invite", "")).toBe(false);
    expect(sshPasswordLogin(host({ "/etc/ssh/sshd_config": "PermitEmptyPasswords yes" }, accounts), "invite", "")).toBe(true);
  });

  it("clé : dérivation déterministe et authorized_keys", () => {
    const pub = sshPublicKey(TEST_PRIVATE_KEY)!;
    expect(pub).toMatch(/^ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI[A-Za-z0-9+/]{43}$/);
    expect(sshPublicKey(TEST_PRIVATE_KEY + "\n")).toBe(pub);
    expect(sshPublicKey("pas une clé")).toBeNull();
    expect(isPrivateKey(TEST_PRIVATE_KEY)).toBe(true);
    const world = makeSshWorld(pub);
    const web01 = world.hosts[1];
    expect(sshKeyLogin(web01, "deploy", TEST_PRIVATE_KEY)).toBe(true);
    expect(sshKeyLogin(web01, "admin", TEST_PRIVATE_KEY)).toBe(false);
    const other = TEST_PRIVATE_KEY.replace("Q1NTE5", "Q1NTE6");
    expect(sshKeyLogin(web01, "deploy", other)).toBe(false);
    web01.vfs.write("/etc/ssh/sshd_config", "PubkeyAuthentication no\n");
    expect(sshKeyLogin(web01, "deploy", TEST_PRIVATE_KEY)).toBe(false);
  });

  it("clé de root : refusée si PermitRootLogin no", () => {
    const pub = sshPublicKey(TEST_PRIVATE_KEY)!;
    const files = { "/root/.ssh/authorized_keys": `no-pty ${pub} root@x\n` };
    const accounts = [{ user: "root", password: "x" }];
    expect(sshKeyLogin(host(files, accounts), "root", TEST_PRIVATE_KEY)).toBe(true);
    expect(sshKeyLogin(host({ ...files, "/etc/ssh/sshd_config": "PermitRootLogin no" }, accounts), "root", TEST_PRIVATE_KEY)).toBe(false);
  });
});

describe("présentation", () => {
  it("empreinte stable par hôte", () => {
    const a = hostKeyFingerprint(host({}));
    expect(a).toMatch(/^SHA256:[A-Za-z0-9+/]{43}$/);
    expect(hostKeyFingerprint(host({}))).toBe(a);
    expect(hostKeyFingerprint({ ...host({}), ip: "10.10.9.8" })).not.toBe(a);
  });

  it("home et MOTD", () => {
    expect(accountHome({ user: "root", password: "" })).toBe("/root");
    expect(accountHome({ user: "bob", password: "" })).toBe("/home/bob");
    expect(accountHome({ user: "www", password: "", home: "/var/www" })).toBe("/var/www");
    expect(sshMotd(host({}))).toContain("Welcome to Ubuntu 22.04.4 LTS (GNU/Linux 5.15.0-91-generic x86_64)");
    expect(sshMotd(host({}, [], "Ubuntu 20.04"))).toContain("Welcome to Ubuntu 20.04.6 LTS");
    expect(sshMotd(host({ "/etc/motd": "Accès réservé.\n" }))).toBe("Accès réservé.\n");
    expect(sshMotd(host({}, [], "Linux"))).toBe("");
  });
});
