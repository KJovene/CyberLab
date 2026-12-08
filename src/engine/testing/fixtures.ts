import { EventLog } from "../events/eventLog";
import { createDefaultRegistry } from "../commands/registry";
import { ShellSession } from "../shell/session";
import { createHttpService } from "../services/http";
import type { World } from "../world/types";
import { Vfs } from "../world/vfs";

export function makeTestWorld(clock: () => Date = () => new Date("2026-12-08T13:32:00Z")): World {
  const attacker = {
    ip: "10.10.0.2",
    hostname: "kali",
    os: "Kali GNU/Linux",
    up: true,
    vfs: Vfs.fromRecord({
      "/home/recrue/mission.txt": "Bienvenue",
      "/home/recrue/notes/todo.txt": "scanner\nvisiter\n",
    }, ["/etc"]),
    services: [],
    accounts: [],
  };
  const target = {
    ip: "10.10.0.10",
    hostname: "web01.test.local",
    os: "Linux",
    up: true,
    vfs: Vfs.fromRecord({ "/var/www/html/index.html": "<h1>Test</h1>" }),
    services: [
      { port: 22, protocol: "tcp" as const, name: "ssh", version: "OpenSSH 8.9p1" },
      createHttpService({
        version: "nginx 1.18.0",
        routes: [
          {
            method: "POST",
            path: "/login",
            handle: (req) =>
              req.form.user === "admin" && req.form.pass === "admin"
                ? { status: 200, headers: {}, body: "OK" }
                : { status: 401, headers: {}, body: "Unauthorized" },
          },
        ],
      }),
    ],
    accounts: [],
  };
  return { hosts: [attacker, target], attacker, clock };
}

export function makeSession(world: World = makeTestWorld(), opts: { shouldStop?: () => boolean } = {}): ShellSession {
  return new ShellSession({ world, events: new EventLog(), registry: createDefaultRegistry(), shouldStop: opts.shouldStop });
}
