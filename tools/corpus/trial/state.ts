/** État d'un monde : ses disques, ses processus. Texte exact et empreintes : `backend/corpus/README.md`. */
import type { MissionRun } from "@/engine/game/missionRun";
import type { Host } from "@/engine/world/types";
import type { Vfs } from "@/engine/world/vfs";
import { fnv1a32 } from "../compact";
import { byLines, canonical } from "../json";
import { nodeOf } from "../vfs/record";

/** Nœuds d'un disque, un dossier avant son contenu : ce que leurs lignes et leur empreinte décrivent. */
function diskLines(vfs: Vfs): string[] {
  return vfs.tree("/").map((path) => {
    const node = nodeOf(vfs.lstat(path)!);
    return canonical({ path, ...node, ...(node.kind === "file" ? { content: vfs.read(path) } : {}) });
  });
}

export const diskText = (vfs: Vfs): string => diskLines(vfs).map((line) => `${line}\n`).join("");

/** Empreinte du disque de chaque machine, par adresse. */
export const diskHashes = (run: MissionRun): Record<string, string> =>
  Object.fromEntries(run.session.world.hosts.map((host) => [host.ip, fnv1a32(Buffer.from(diskText(host.vfs), "utf8"))]));

/** Une machine telle qu'elle est maintenant, un nœud et un processus par ligne. */
export function serializeHost(host: Host): string {
  return byLines({
    ip: host.ip,
    // Relus : les lignes écrites sont exactement celles de l'empreinte.
    nodes: diskLines(host.vfs).map((line) => JSON.parse(line)),
    processes: host.processes!.map(({ startedAt, ...process }) => ({ ...process, startedAtMs: startedAt.getTime() })),
    nextPid: host.system!.nextPid,
  });
}

/**
 * Tout ce qu'une partie rechargée doit retrouver : invite, événements, disques (contenu, droits, dates, numéros),
 * processus et variables du shell ouvert.
 */
export function worldState(run: MissionRun): string {
  const { session } = run;
  return JSON.stringify([
    session.prompt(),
    session.inputMasked(),
    run.events.all(),
    session.world.hosts.map((host) => [diskText(host.vfs), host.processes, host.system]),
    [session.shellDepth, session.cwd, session.umask, session.lastStatus, [...session.env], [...session.exported]],
  ]);
}
