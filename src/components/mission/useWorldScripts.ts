"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { MissionRun } from "@/engine/game/missionRun";
import { isBashScriptPath } from "@/engine/game/runActions";
import type { Library } from "@/components/atelier/useLibrary";

/**
 * Copie de chaque script bash (.sh) de l'onglet Code dans la machine de la mission (`~/scripts/<chemin>`,
 * action `file-write`), pour que `ls`, `cat`, `chmod +x`, `./script.sh` et `bash script.sh` le voient :
 * - à chaque enregistrement d'un .sh (bibliothèque, `onSaved`) ;
 * - à « Exécuter » d'un .sh (contenu de l'éditeur, même pas encore enregistré) ;
 * - avant chaque ligne du terminal, si le .sh affiché a été modifié sans être encore enregistré
 *   (l'enregistrement automatique attend une seconde après la dernière frappe), ou depuis sa dernière
 *   copie, ou si sa dernière copie a été refusée ;
 * - sur demande (« Copier dans la machine »).
 * Jamais au chargement : au premier enregistrement ou à la première exécution de la page, les autres .sh de
 * la bibliothèque absents de la machine (ou différents) y sont copiés aussi. Un script modifié dans le
 * terminal (`echo … >> scripts/x.sh`) n'est réécrit que si le joueur modifie ce fichier dans l'onglet Code.
 */
export type WorldScriptState =
  /** Même contenu dans l'éditeur et dans la machine. */
  | "copied"
  /** Pas encore dans la machine de cette mission. */
  | "absent"
  /** La machine a une autre version (modifiée dans le terminal, ou éditeur pas encore copié). */
  | "different";

export function useWorldScripts(run: MissionRun, lib: Library) {
  /** Contenu copié dans la machine par cette page (ou trouvé identique), par chemin. */
  const synced = useRef(new Map<string, string>());
  /** Copies refusées (script Python en cours, droits…) : réessayées avant la prochaine ligne du terminal. */
  const failed = useRef(new Set<string>());
  /** Copie des .sh de la bibliothèque : à faire au premier enregistrement ou à la première exécution. */
  const initial = useRef<"todo" | "running" | "done">("todo");
  const [error, setError] = useState<{ path: string; message: string } | null>(null);
  const [, setVersion] = useState(0);
  const libRef = useRef(lib);
  useEffect(() => {
    libRef.current = lib;
  });

  /** Écrit `content` dans la machine ; vrai si elle a désormais ce contenu. */
  const write = useCallback(
    (path: string, content: string): boolean => {
      const r = run.writeFile(path, content);
      if (r.ok) synced.current.set(path, content);
      if (r.ok) failed.current.delete(path);
      else failed.current.add(path);
      setError(r.ok ? null : { path, message: r.message });
      setVersion((v) => v + 1);
      return r.ok;
    },
    [run],
  );

  /** Première copie de la page : les .sh de la bibliothèque absents ou différents dans la machine. */
  const copyLibrary = useCallback(async () => {
    if (initial.current !== "todo") return;
    initial.current = "running";
    const listed = await libRef.current.list();
    if ("error" in listed) {
      initial.current = "todo";
      return;
    }
    for (const f of listed.files) {
      if (f.language !== "bash" || synced.current.has(f.path)) continue;
      const r = await libRef.current.read(f.path);
      // Copié entre-temps (enregistrement, Exécuter) : la version la plus récente est déjà dans la machine.
      if (!r.ok || synced.current.has(f.path)) continue;
      if (run.scriptFile(f.path) === r.file.content) synced.current.set(f.path, r.file.content);
      else write(f.path, r.file.content);
    }
    initial.current = "done";
  }, [run, write]);

  /** `content` de `path` copié dans la machine s'il a changé depuis la dernière copie de cette page. */
  const sync = useCallback(
    (path: string, content: string) => {
      if (!isBashScriptPath(path)) return;
      if (synced.current.get(path) !== content) write(path, content);
      void copyLibrary();
    },
    [write, copyLibrary],
  );

  /** Avant une ligne du terminal : le .sh affiché, modifié mais pas encore enregistré, est copié. */
  const beforeLine = useCallback(() => {
    const l = libRef.current;
    const file = l.snapshot();
    if (file?.language !== "bash") return;
    const pending = l.save.state === "dirty" || l.save.state === "saving";
    const edited = synced.current.has(file.path) || failed.current.has(file.path);
    if ((pending || edited) && synced.current.get(file.path) !== file.content) write(file.path, file.content);
  }, [write]);

  /** État de la copie du fichier affiché dans la machine. */
  const stateOf = (path: string, content: string): WorldScriptState => {
    const world = run.scriptFile(path);
    if (world === null) return "absent";
    return world === content ? "copied" : "different";
  };

  return {
    sync,
    beforeLine,
    stateOf,
    /** Dernière copie refusée (droits, taille, script Python en cours…), à afficher. */
    error,
  };
}

export type WorldScripts = ReturnType<typeof useWorldScripts>;
