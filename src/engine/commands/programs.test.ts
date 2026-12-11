import { describe, expect, it } from "vitest";
import type { ShellSession } from "../shell/session";
import { makeAccountsSession } from "../testing/fixtures";

/** Délégation précise, écrite avec le chemin des programmes (comme dans un vrai /etc/sudoers). */
const SUDOERS = "Defaults env_reset\nroot ALL=(ALL:ALL) ALL\nrecrue ALL=(root) /usr/bin/chmod, /usr/bin/chown\nrecrue ALL=(admin) /usr/bin/cat\n";

const run = (s: ShellSession, line: string) => s.execute(line);

describe("programmes désignés par leur chemin (/usr/bin, /bin)", () => {
  it("/usr/bin/cat, /bin/ls, chemin relatif : la commande simulée, à l'emplacement que donne which", () => {
    const s = makeAccountsSession();
    s.execute("echo bonjour > f");
    expect(run(s, "which cat").stdout).toBe("/usr/bin/cat\n");
    expect(run(s, "/usr/bin/cat f")).toMatchObject({ stdout: "bonjour\n", exitCode: 0 });
    expect(run(s, "/bin/cat f")).toMatchObject({ stdout: "bonjour\n", exitCode: 0 });
    expect(run(s, "../../usr/bin/cat f")).toMatchObject({ stdout: "bonjour\n", exitCode: 0 });
    expect(run(s, "/usr/bin/echo a | /usr/bin/tr a b").stdout).toBe("b\n");
    expect(run(s, "/bin/bash -c 'echo depuis bash'").stdout).toBe("depuis bash\n");
    // Ailleurs, ou une commande interne seulement : aucun programme à cet endroit.
    expect(run(s, "/usr/sbin/cat f")).toMatchObject({ stderr: "bash: /usr/sbin/cat: No such file or directory", exitCode: 127 });
    expect(run(s, "/usr/bin/cd /tmp")).toMatchObject({ stderr: "bash: /usr/bin/cd: No such file or directory", exitCode: 127 });
    expect(run(s, "/usr/bin/inconnu")).toMatchObject({ exitCode: 127 });
  });

  it("un vrai fichier du monde à cet endroit reste un script", () => {
    const s = makeAccountsSession();
    s.world.attacker.vfs.mkdirp("/usr/local/bin");
    s.world.attacker.vfs.write("/usr/local/bin/hint", "#!/bin/bash\necho script local\n");
    s.world.attacker.vfs.setAttrs("/usr/local/bin/hint", { mode: 0o755 });
    expect(run(s, "/usr/local/bin/hint").stdout).toBe("script local\n");
  });

  it("find -exec et xargs acceptent le chemin d'un programme", () => {
    const s = makeAccountsSession();
    s.execute("mkdir d; echo un > d/a");
    expect(run(s, "find d -type f -exec /usr/bin/cat {} \\;").stdout).toBe("un\n");
    expect(run(s, "echo d/a | xargs /bin/cat").stdout).toBe("un\n");
  });

  it("sudo compare le chemin du programme à ses règles : /usr/bin/chmod, -u admin /bin/cat", () => {
    const s = makeAccountsSession(SUDOERS);
    expect(run(s, "sudo /usr/bin/chmod 640 /srv/f").exitCode).toBe(0);
    expect(run(s, "recrue").exitCode).toBe(0);
    expect(run(s, "stat -c %a /srv/f").stdout).toBe("640\n");
    expect(run(s, "sudo /bin/chown recrue /srv/f").exitCode).toBe(0);
    expect(run(s, "sudo -u admin /bin/cat /srv/partage/secret.txt").stdout).toBe("motif confidentiel\n");
    expect(run(s, "sudo -u admin /usr/bin/cat /srv/partage/secret.txt").stdout).toBe("motif confidentiel\n");
    // Refus : le chemin affiché une seule fois, comme sudo.
    expect(run(s, "sudo /usr/bin/cat /srv/partage/secret.txt").stderr).toBe(
      "Sorry, user recrue is not allowed to execute '/usr/bin/cat /srv/partage/secret.txt' as root on kali.",
    );
    expect(run(s, "sudo /usr/bin/rm /srv/f").stderr).toBe("Sorry, user recrue is not allowed to execute '/usr/bin/rm /srv/f' as root on kali.");
  });
});
