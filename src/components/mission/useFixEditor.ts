import { useCallback, useEffect, useRef, useState } from "react";
import { FIX_REFUSED, type FixReport } from "@/engine/game/fix";
import type { MissionRun } from "@/engine/game/missionRun";
import { SAVE_DELAY_MS } from "@/components/atelier/useLibrary";

type FileRef = { host: string; path: string };
const keyOf = (f: FileRef) => `${f.host}\n${f.path}`;

export type FixEditor = {
  /** Contenu affiché d'un fichier corrigeable : brouillon en cours, sinon contenu de la partie. */
  contentOf: (f: FileRef & { content: string }) => string;
  /** Frappe dans l'éditeur : enregistrée (`fix-edit`) après une pause de frappe, comme dans l'Atelier. */
  edit: (f: FileRef, content: string) => void;
  /** Vérifie la correction après avoir enregistré les brouillons ; refusée si l'un d'eux ne peut pas l'être. */
  check: () => FixReport;
  /**
   * Fermeture de la page : enregistre tout de suite les brouillons dans la partie (la sauvegarde les envoie
   * ensuite). Vrai s'il y en avait.
   */
  flushForExit: () => boolean;
  /** Dernier refus d'enregistrement (fichier trop gros, journal plein, script en cours). */
  error: string | null;
};

/**
 * Brouillons de la phase de correction. Chaque fichier modifié est enregistré dans la partie
 * (`run.editFix`, action `fix-edit` sauvegardée comme les autres) `SAVE_DELAY_MS` après la dernière frappe,
 * avant une vérification et au démontage ; refusé pendant un script, il est réessayé à la fin du script. À déclarer avant `useRunSync` : au démontage, la sauvegarde
 * automatique écoute encore quand le dernier brouillon est enregistré.
 */
export function useFixEditor(run: MissionRun): FixEditor {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  /** Brouillons pas encore enregistrés (dernière version de chaque fichier). */
  const unsaved = useRef(new Map<string, FileRef & { content: string }>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Un enregistrement a été refusé pendant un script : à refaire quand il se termine. */
  const afterScript = useRef(false);

  /**
   * Enregistre les brouillons ; un refus n'empêche pas les autres fichiers de l'être. Message du premier
   * refus, sinon `null`.
   */
  const flush = useCallback((): string | null => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    let first: string | null = null;
    for (const [key, e] of [...unsaved.current]) {
      const r = run.editFix(e.host, e.path, e.content);
      if (r.ok) {
        unsaved.current.delete(key);
        continue;
      }
      if (r.message === FIX_REFUSED.scriptRunning) afterScript.current = true;
      first ??= r.message;
    }
    return first;
  }, [run]);

  const save = useCallback(() => setError(flush()), [flush]);

  useEffect(
    () => () => {
      flush();
    },
    [flush],
  );

  // Fin du script (les abonnés sont prévenus) : les brouillons refusés pendant son exécution partent.
  useEffect(
    () =>
      run.subscribe(() => {
        if (!afterScript.current || run.scriptRunning()) return;
        afterScript.current = false;
        save();
      }),
    [run, save],
  );

  const edit = useCallback(
    (f: FileRef, content: string) => {
      const key = keyOf(f);
      unsaved.current.set(key, { host: f.host, path: f.path, content });
      setDrafts((d) => ({ ...d, [key]: content }));
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(save, SAVE_DELAY_MS);
    },
    [save],
  );

  const check = useCallback((): FixReport => {
    const refused = flush();
    setError(refused);
    if (refused !== null) return { validated: false, attacks: [], functional: [], hardening: [], refused };
    return run.checkFix();
  }, [flush, run]);

  const flushForExit = useCallback((): boolean => {
    if (unsaved.current.size === 0) return false;
    save();
    return true;
  }, [save]);

  return {
    flushForExit,
    contentOf: (f) => drafts[keyOf(f)] ?? f.content,
    edit,
    check,
    error,
  };
}
