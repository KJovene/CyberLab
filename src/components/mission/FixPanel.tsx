"use client";

import { useEffect, useId, useRef, useState, type Ref } from "react";
import type { FixReport } from "@/engine/game/fix";
import type { MissionRun } from "@/engine/game/missionRun";
import type { MissionDefinition } from "@/engine/game/missionTypes";
import { fixBonusXp } from "@/engine/game/scoring";
import { CodeEditor, type CodeEditorHandle } from "@/components/atelier/CodeEditor";
import { SymbolBar } from "@/components/atelier/SymbolBar";
import { Button } from "@/components/ui/Button";
import { ReferenceFix } from "./DebriefPanel";
import { FixReportView } from "./FixReportView";
import { RestartButton } from "./RestartButton";
import type { FixEditor } from "./useFixEditor";

const INTRO =
  "Tu as prouvé que la faille existe : à toi de la réparer. Modifie les fichiers de la cible ci-dessous, puis vérifie ta correction. CyberLab rejoue chaque attaque connue (elles doivent toutes échouer) et vérifie que le service fonctionne toujours pour ses utilisateurs légitimes.";

type Props = {
  def: Pick<MissionDefinition, "xp" | "correction">;
  run: MissionRun;
  editor: FixEditor;
  /** Titre du panneau, focalisable (« Corriger la faille » du débrief y amène). */
  headingRef?: Ref<HTMLHeadingElement>;
};

/**
 * Phase de correction : fichiers corrigeables de la cible ouverts dans l'éditeur, « Vérifier ma
 * correction » (rapport test par test), « Voir le correctif de référence » (confirmation : le bonus
 * est divisé par deux avant la validation). Correction validée : bandeau « Faille corrigée » et XP.
 */
export function FixPanel({ def, run, editor, headingRef }: Props) {
  const headingId = useId();
  const code = useRef<CodeEditorHandle>(null);
  const reportBox = useRef<HTMLDivElement>(null);
  const files = run.fixFiles();
  const [selected, setSelected] = useState(0);
  /** Nombre de vérifications demandées : chaque rapport est réannoncé, même identique. */
  const [attempt, setAttempt] = useState(0);
  const [refused, setRefused] = useState<FixReport | null>(null);
  /** Refus de « Voir le correctif de référence » (script en cours…). */
  const [revealError, setRevealError] = useState<string | null>(null);
  const correction = def.correction;

  useEffect(() => {
    if (attempt > 0) reportBox.current?.scrollIntoView?.({ block: "nearest" });
  }, [attempt]);

  if (!correction || files.length === 0) return null;
  const state = run.fixState();
  const file = files[Math.min(selected, files.length - 1)];
  const report = refused ?? state.lastReport;
  const xp = fixBonusXp(def.xp, { revealedBeforeValidation: state.revealedBeforeValidation, hardeningCount: state.hardening });

  function check() {
    const r = editor.check();
    setRefused(r.refused ? r : null);
    setAttempt((n) => n + 1);
  }

  return (
    <section
      aria-labelledby={headingId}
      className={`rounded-panel border bg-ardoise p-4 ${state.validated ? "border-signal" : "border-sodium"}`}
    >
      <h2 id={headingId} ref={headingRef} tabIndex={-1} className="mb-2 text-lg font-bold text-papier">
        Corriger la faille
      </h2>
      <p className="text-base text-brume">{INTRO}</p>
      <p className="mt-1 text-sm text-brume">Pour supprimer un fichier du serveur, vide-le entièrement.</p>

      {state.validated ? (
        <div className="mt-3 rounded-control border border-signal bg-signal/10 p-3">
          <p className="text-base font-bold text-signal">Faille corrigée</p>
          <p className="text-base text-papier">
            +{xp.total} XP : {xp.correction} pour la correction
            {xp.hardening > 0 ? `, ${xp.hardening} pour le renforcement` : ""}.
          </p>
          {state.revealedBeforeValidation ? (
            <p className="text-sm text-brume">Bonus divisé par deux : le correctif de référence avait été affiché avant la validation.</p>
          ) : null}
        </div>
      ) : null}

      <div role="group" aria-label="Fichiers à corriger" className="mt-3 grid gap-2">
        {files.map((f, i) => {
          const edited = f.edited || editor.contentOf(f) !== f.content;
          return (
            <button
              key={`${f.host}\n${f.path}`}
              type="button"
              aria-pressed={f === file}
              onClick={() => setSelected(i)}
              className={`min-h-11 rounded-control border px-3 py-1.5 text-left transition-colors ${
                f === file ? "border-sodium bg-sodium/15 text-papier hover:bg-sodium/25" : "border-trait text-brume hover:bg-trait/20 hover:text-papier"
              }`}
            >
              <span className="block text-base font-bold">
                {f.label}
                {edited ? <span className="ml-2 text-sm font-normal text-sodium">modifié</span> : null}
              </span>
              <span className="block break-all font-mono text-sm">{f.path}</span>
            </button>
          );
        })}
      </div>

      <div className="mt-3 flex flex-col overflow-hidden rounded-control border border-trait">
        <CodeEditor
          key={`${file.host}\n${file.path}`}
          ref={code}
          value={editor.contentOf(file)}
          onChange={(v) => editor.edit(file, v)}
          language={file.language}
          label={`Fichier ${file.path}`}
          wrap
          // Hauteur selon l'écran (dvh) : 40 % de l'écran sur téléphone et tablette (la barre de symboles reste proche avec le clavier ouvert).
          className="h-[40dvh] min-h-40 lg:h-72"
        />
        <SymbolBar language={file.language} onInsert={(text) => code.current?.insert(text)} />
      </div>
      {(editor.error && !refused) || revealError ? (
        <p role="alert" className="mt-2 text-base text-alerte">
          {editor.error && !refused ? editor.error : revealError}
        </p>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button variant="primary" onClick={check}>
          Vérifier ma correction
        </Button>
        {!state.validated && !state.revealed ? (
          <RestartButton
            onConfirm={() => {
              const r = run.revealFix();
              setRevealError(r.ok ? null : r.message);
            }}
            label="Voir le correctif de référence"
            question="Le bonus de correction sera divisé par deux. L'afficher quand même ?"
            confirmLabel="Oui, l'afficher"
          />
        ) : null}
      </div>

      <div ref={reportBox} className="mt-3 scroll-mt-3">
        {report ? <FixReportView key={attempt} report={report} /> : null}
      </div>

      {state.validated || state.revealed ? (
        <ReferenceFix explanation={correction.explanation} reference={correction.reference} files={correction.files} />
      ) : null}
    </section>
  );
}
