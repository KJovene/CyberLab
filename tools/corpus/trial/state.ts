import type { MissionRun } from "@/engine/game/missionRun";

/**
 * Tout ce qu'une partie rechargée doit retrouver : invite, événements, disques (contenu, droits, dates, numéros),
 * processus et variables du shell ouvert.
 */
export function worldState(run: MissionRun): string {
  const { session } = run;
  const disk = (host: (typeof session.world.hosts)[number]) =>
    host.vfs.tree("/").map((path) => {
      const info = host.vfs.lstat(path);
      return [path, info, info?.kind === "file" ? host.vfs.read(path) : null];
    });
  return JSON.stringify([
    session.prompt(),
    session.inputMasked(),
    run.events.all(),
    session.world.hosts.map((host) => [disk(host), host.processes, host.system]),
    [session.shellDepth, session.cwd, session.umask, session.lastStatus, [...session.env], [...session.exported]],
  ]);
}
