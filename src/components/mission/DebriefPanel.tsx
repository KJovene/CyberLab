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
  /** XP acquise sur la mission (calculée comme le serveur : `progressXp`). */
  xp: number;
  /** XP qu'ajouterait une correction validée (`fixXpAvailable`) ; 0 : rien à gagner de plus. */
  fixXp?: number;
  /** Correction validée lors d'une partie précédente (progression enregistrée). */
  fixedBefore?: boolean;
  /** Mission suivante dans l'ordre, pas encore réussie, proposée ensuite (`nextMission`). */
  next?: { id: string; title: string } | null;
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
 * Débrief après la capture : XP gagnée, étape de correction (avec l'XP qu'elle rapporterait), chemins
 * trouvés (titre) et restants (catégorie seulement), explication et bonnes pratiques (texte du débrief),
 * correctif de référence une fois la correction validée ou la référence affichée, puis Mission suivante
 * et Rejouer.
 */
export function DebriefPanel({ def, xp, fixXp = 0, fixedBefore = false, next = null, pathsFound, fixed, showReference, onOpenCorrection, onReplay }: Props) {
  const found = def.paths.filter((p) => pathsFound.includes(p.id));
  const left = def.paths.filter((p) => !pathsFound.includes(p.id));
  const correction = def.correction;
  const hasFix = Boolean(correction && onOpenCorrection);
  // Correction à faire : jamais validée (une correction validée avant se revoit sans être imposée).
  const toFix = hasFix && !fixed && !fixedBefore;
  const possible = fixXp > 0 ? ` (+${fixXp} XP possibles)` : "";
  const nextLink = (variant: "primary" | "secondary") =>
    next ? (
      <Button href={`/missions/${next.id}`} variant={variant}>
        Mission suivante : {next.title}
      </Button>
    ) : null;
  return (
    <Panel title="Mission accomplie" tone="success">
      <dl className="mb-4 flex items-baseline gap-3">
        <dt className="text-base text-brume">XP gagnée</dt>
        <dd className="font-mono text-2xl font-bold text-papier">{xp} XP</dd>
      </dl>

      {correction && onOpenCorrection ? (
        fixed ? (
          // Faille corrigée : la mission suivante devient l'action principale, en haut du débrief.
          <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
            <p className="text-base font-bold text-signal">✓ Faille corrigée.</p>
            {nextLink("primary")}
            <Button onClick={onOpenCorrection}>Revoir ma correction</Button>
          </div>
        ) : (
          <div className="mb-4 rounded-control border border-sodium bg-sodium/10 p-3">
            <p className="text-base text-papier">
              {fixedBefore
                ? "Ta correction est déjà validée. Tu peux la revoir ou l'améliorer."
                : "Prochaine étape : corrige la faille que tu as exploitée."}
            </p>
            <Button variant={toFix ? "primary" : "secondary"} className="mt-2" onClick={onOpenCorrection}>
              {fixedBefore ? `Revoir ma correction${possible}` : `Corriger la faille${possible}`}
            </Button>
          </div>
        )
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

      {/* Une seule action principale : corriger d'abord, puis la mission suivante, sinon rejouer. */}
      <div className="mt-4 flex flex-wrap gap-2">
        {hasFix && fixed ? null : nextLink(toFix ? "secondary" : "primary")}
        <Button variant={toFix || next ? "secondary" : "primary"} onClick={onReplay}>
          Rejouer
        </Button>
      </div>
    </Panel>
  );
}
