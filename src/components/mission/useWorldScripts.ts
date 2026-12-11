"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { MissionRun } from "@/engine/game/missionRun";
import { isBashScriptPath } from "@/engine/game/runActions";
import type { Library } from "@/components/atelier/useLibrary";

/**
 * Copie des scripts bash (.sh) de l'onglet Code dans la machine de la mission (`~/scripts/<chemin>`,
 * action `file-write`), pour que `ls`, `cat`, `chmod +x`, `./script.sh` et `bash script.sh` les voient.
 * Règle (Ruling P7-R21) — une copie à la fois, jamais au chargement ni en bloc :
 * - quand ce fichier est enregistré, exécuté (« Exécuter ») ou ouvert dans l'onglet Code, ou lancé au
 *   terminal alors qu'il est absent de la machine (`MissionScreen`), ou avant une ligne du terminal s'il a
 *   des modifications pas encore copiées ;
 * - la copie remplace en silence la version de la machine seulement si celle-ci est la dernière copiée
 *   par l'onglet Code (dernière action `file-write` du journal pour ce chemin) ; une version modifiée au
 *   terminal n'est remplacée que sur demande (« Remplacer la version de la machine »).
 */
export type WorldScriptState =
  /** Même contenu dans l'éditeur et dans la machine. */
  | "copied"
  /** Pas encore dans la machine de cette mission. */
  | "absent"
  /** La machine a la copie précédente de l'onglet Code : la prochaine copie la remplace. */
  | "stale"
  /** La machine a une version modifiée au terminal : remplacée seulement sur demande. */
  | "diverged";

/** Résultat d'une copie : faite (ou déjà à jour), refusée car la machine a une autre version, refusée. */
export type CopyOutcome = "copied" | "diverged" | "refused";

export const DIVERGED_MESSAGE =
  "Ta machine a une autre version de ce script (modifiée dans le terminal) : choisis « Remplacer la version de la machine » pour y mettre celle de l'éditeur.";

export function useWorldScripts(run: MissionRun, lib: Library) {
  const [error, setError] = useState<{ path: string; message: string } | null>(null);
  const [, setVersion] = useState(0);
  const libRef = useRef(lib);
  useEffect(() => {
    libRef.current = lib;
  });

  const stateOf = useCallback(
    (path: string, content: string): WorldScriptState => {
      const world = run.scriptFile(path);
      if (world === null) return "absent";
      if (world === content) return "copied";
      return world === run.lastFileWrite(path) ? "stale" : "diverged";
    },
    [run],
  );

  /**
   * Copie `content` dans la machine selon la règle ; `replace` : remplace aussi une version modifiée ;
   * `quiet` : une version modifiée n'affiche pas d'alerte (l'état « autre version » suffit : ouverture,
   * enregistrement automatique).
   */
  const copy = useCallback(
    (path: string, content: string, opts: { replace?: boolean; quiet?: boolean } = {}): CopyOutcome => {
      if (!isBashScriptPath(path)) return "refused";
      const state = stateOf(path, content);
      if (state === "copied") {
        setError((e) => (e?.path === path ? null : e));
        return "copied";
      }
      if (state === "diverged" && opts.replace !== true) {
        if (opts.quiet !== true) setError({ path, message: DIVERGED_MESSAGE });
        setVersion((v) => v + 1);
        return "diverged";
      }
      const r = run.writeFile(path, content);
      setError(r.ok ? null : { path, message: r.message });
      setVersion((v) => v + 1);
      return r.ok ? "copied" : "refused";
    },
    [run, stateOf],
  );

  /**
   * Contenu enregistré par la bibliothèque. Une réponse plus ancienne que le contenu de l'éditeur (le joueur
   * a tapé depuis) est ignorée : la version suivante sera copiée à son tour, sans aller-retour.
   */
  const saved = useCallback(
    (path: string, content: string) => {
      const shown = libRef.current.snapshot();
      if (shown?.path === path && shown.content !== content) return;
      copy(path, content, { quiet: true });
    },
    [copy],
  );

  /** Avant une ligne du terminal : le .sh affiché, modifié mais pas encore copié, est copié (s'il peut l'être). */
  const beforeLine = useCallback(() => {
    const l = libRef.current;
    const file = l.snapshot();
    if (file?.language !== "bash") return;
    const pending = l.save.state === "dirty" || l.save.state === "saving";
    const state = stateOf(file.path, file.content);
    if (pending && state !== "copied" && state !== "diverged") copy(file.path, file.content, { quiet: true });
  }, [copy, stateOf]);

  return {
    stateOf,
    copy,
    saved,
    beforeLine,
    /** Dernière copie refusée (version différente, droits, taille, script Python en cours…), à afficher. */
    error,
  };
}

export type WorldScripts = ReturnType<typeof useWorldScripts>;
