import { isDeletion } from "@/engine/game/fix";
import type { FixEdit, FixFile, MissionDefinition } from "@/engine/game/missionTypes";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Panel";

/** Correctif de référence : explication puis contenu corrigé de chaque fichier. */
export function ReferenceFix({
  explanation,
  reference,
  files,
  className = "",
}: {
  explanation: string;
  reference: FixEdit[];
  files: FixFile[];
  className?: string;
}) {
  return (
    <section className={`mt-4 ${className}`}>
      <h3 className="text-base font-bold text-papier">Correctif de référence</h3>
      <p className="mt-1 whitespace-pre-line text-base text-papier">{explanation}</p>
      {reference.map((r) => {
        const label = files.find((f) => f.host === r.host && f.path === r.path)?.label;
        return (
          <figure key={`${r.host}\n${r.path}`} className="mt-3">
            <figcaption className="text-sm text-brume">
              {label ? `${label} — ` : ""}
              <span className="font-mono">{r.path}</span>
            </figcaption>
            {isDeletion(r.content) ? (
              <p className="mt-1 text-base text-papier">Fichier supprimé du serveur.</p>
            ) : (
              // Renvoi à la ligne : pas de défilement horizontal au doigt.
              <pre className="mt-1 whitespace-pre-wrap break-all rounded-control border border-trait bg-encre p-2 font-mono text-sm text-papier">
                {r.content}
              </pre>
            )}
          </figure>
        );
      })}
    </section>
  );
}

type Props = {
  def: Pick<MissionDefinition, "debrief" | "paths" | "correction">;
  /** Ids des chemins vers le flag trouvés pendant la partie. */
  pathsFound: readonly string[];
  /** Correction validée. */
  fixed: boolean;
  /** Correctif de référence consultable (correction validée, ou référence révélée). */
  showReference: boolean;
  /** Ouvre le panneau de correction (absent : mission sans phase de correction). */
  onOpenCorrection?: () => void;
  onReplay: () => void;
};

/** Chemins restants : leur nombre et leurs catégories, jamais leur détail. */
function remaining(categories: string[]): string {
  const n = categories.length;
  return `Il reste ${n} chemin${n > 1 ? "s" : ""} : ${[...new Set(categories)].join(", ")}`;
}

/**
 * Débrief après la capture : chemins trouvés (titre) et restants (catégorie seulement), étape de
 * correction, explication et bonnes pratiques (texte du débrief), correctif de référence une fois la
 * correction validée ou la référence affichée.
 */
export function DebriefPanel({ def, pathsFound, fixed, showReference, onOpenCorrection, onReplay }: Props) {
  const found = def.paths.filter((p) => pathsFound.includes(p.id));
  const left = def.paths.filter((p) => !pathsFound.includes(p.id));
  const correction = def.correction;
  return (
    <Panel title="Mission accomplie" tone="success">
      {correction && onOpenCorrection ? (
        <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
          <p className={`text-base ${fixed ? "font-bold text-signal" : "text-papier"}`}>
            {fixed ? "✓ Faille corrigée." : "Prochaine étape : corrige la faille que tu as exploitée."}
          </p>
          <Button variant={fixed ? "secondary" : "primary"} onClick={onOpenCorrection}>
            {fixed ? "Revoir ma correction" : "Corriger la faille"}
          </Button>
        </div>
      ) : null}

      <section>
        <h3 className="text-base font-bold text-papier">Chemins vers le flag</h3>
        {found.length > 0 ? (
          <>
            <p className="mt-1 text-base text-brume">Trouvé{found.length > 1 ? "s" : ""} :</p>
            <ul className="mt-1 space-y-1">
              {found.map((p) => (
                <li key={p.id} className="flex gap-2 text-base text-papier">
                  <span aria-hidden="true" className="text-signal">
                    ✓
                  </span>
                  <span>{p.label}</span>
                </li>
              ))}
            </ul>
          </>
        ) : null}
        <p className="mt-2 text-base text-brume">
          {left.length === 0 ? "Tu as trouvé tous les chemins vers le flag." : remaining(left.map((p) => p.category))}
        </p>
      </section>

      <p className="mt-4 whitespace-pre-line text-base text-papier">{def.debrief}</p>

      {correction && showReference ? (
        // Sur grand écran, le panneau de correction est affiché à côté et montre déjà le correctif : une
        // seule copie (le débrief ne le montre que sur mobile, où chaque panneau a son onglet).
        <ReferenceFix
          explanation={correction.explanation}
          reference={correction.reference}
          files={correction.files}
          className={onOpenCorrection ? "lg:hidden" : ""}
        />
      ) : null}

      {/* Une seule action principale : corriger d'abord, rejouer ensuite. */}
      <Button variant={correction && onOpenCorrection && !fixed ? "secondary" : "primary"} className="mt-4" onClick={onReplay}>
        Rejouer
      </Button>
    </Panel>
  );
}
