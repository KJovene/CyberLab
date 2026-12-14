import { expect } from "vitest";
import { MAX_LINE_WORK } from "../limits";
import type { ExecOutput, ShellSession } from "../shell/session";

/**
 * Bornes de temps réel des tests (TESTS uniquement).
 *
 * Le temps réel dépend de la charge de la machine : la suite par défaut (`npm test`) ne le vérifie pas, elle
 * vérifie des compteurs déterministes (travail de la ligne, composants de chemin parcourus, message de
 * borne ou d'arrêt). Les bornes en millisecondes ne sont vérifiées que dans le projet vitest « perf »
 * (`npm run test:perf`, `--mode perf`), à lancer sur une machine au repos.
 */
export const PERF = process.env.CYBERLAB_PERF === "1";

/** Vérifie `elapsed < ms` dans le projet perf seulement (voir `PERF`). */
export function expectQuick(elapsed: number, ms: number, label?: string): void {
  if (PERF) expect(elapsed, label).toBeLessThan(ms);
}

/** Exécute `fn` ; sa durée est bornée par `ms` dans le projet perf seulement (voir `PERF`). */
export function quick<T>(ms: number, fn: () => T, label?: string): T {
  const t = performance.now();
  const r = fn();
  expectQuick(performance.now() - t, ms, label);
  return r;
}

/**
 * Travail de la ligne dépensé par la dernière ligne exécutée par `s` (unités de `spendWork` : fichiers
 * parcourus, commandes lancées, texte traité, étapes des expressions régulières…). Déterministe.
 */
export function lineWork(s: ShellSession): number {
  return MAX_LINE_WORK - s.work.left;
}

/** Exécute `line` et renvoie sa sortie et le travail de la ligne qu'elle a dépensé (`lineWork`). */
export function worked(s: ShellSession, line: string): { r: ExecOutput; work: number } {
  const r = s.execute(line);
  return { r, work: lineWork(s) };
}
