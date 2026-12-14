import { describe, expect, it } from "vitest";
import { MissionRun } from "../../engine/game/missionRun";
import { getMission } from "../index";

/** Droits du monde de la mission : fichiers du système à root, dossiers personnels à leur compte. */
const def = getMission("serveur-oublie")!;

function deploy(): MissionRun {
  const run = new MissionRun(def, { clock: () => new Date("2026-12-08T13:32:00Z") });
  for (const l of ["ssh deploy@10.10.3.10", "yes", "Deploy2023!"]) run.execute(l);
  return run;
}

describe("mission 2 — droits et comptes du serveur", () => {
  it("deploy possède son dossier ; le mot de passe en clair et le dossier de sauvegarde lui sont fermés", () => {
    const run = deploy();
    expect(run.execute("id").stdout).toBe("uid=1000(deploy) gid=1000(deploy) groups=1000(deploy)\n");
    expect(run.execute("ls -l flag.txt").stdout).toMatch(/^-rw-r--r-- 1 deploy deploy \d+ Dec  8 13:32 flag\.txt\n$/);
    expect(run.execute("ls -la .ssh").stdout).toMatch(/^total \d+\ndrwx------ 2 deploy deploy 4096 .* \.\n[\s\S]*-rw------- 1 deploy deploy .* authorized_keys\n$/);
    expect(run.execute("cat /etc/cyberlab/passwords").stderr).toBe("cat: /etc/cyberlab/passwords: Permission denied");
    expect(run.execute("ls /home/sauvegarde").stderr).toBe("ls: cannot open directory '/home/sauvegarde': Permission denied");
    expect(run.execute("cat /etc/vsftpd.conf").exitCode).toBe(0);
    // deploy n'est pas dans sudoers.
    run.execute("sudo cat /etc/cyberlab/passwords");
    expect(run.execute("Deploy2023!").stderr).toBe("deploy is not in the sudoers file.");
  });

  it("sur kali, recrue est dans le groupe sudo (mot de passe recrue)", () => {
    const run = new MissionRun(def, { clock: () => new Date("2026-12-08T13:32:00Z") });
    expect(run.execute("id").stdout).toBe("uid=1000(recrue) gid=1000(recrue) groups=1000(recrue),27(sudo)\n");
    run.execute("sudo whoami");
    expect(run.execute("recrue").stdout).toBe("root\n");
  });
});
