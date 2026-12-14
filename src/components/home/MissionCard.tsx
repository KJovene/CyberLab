"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { RestartButton } from "@/components/mission/RestartButton";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Panel";
import { NIVEAU_LABEL, THEMATIQUE_LABEL } from "@/catalogue/thematiques";
import type { DashboardMission } from "@/server/progress";

const FAILED = "Impossible d'effacer la partie — vérifie ta connexion et réessaie.";

type Props = {
  mission: DashboardMission;
  /** Date de réussite déjà formatée côté serveur (JJ/MM/AAAA). */
  completedOn?: string | null;
};

/** Carte de mission : état (nouvelle, en cours, terminée) et actions associées. Toutes les missions sont ouvertes. */
export function MissionCard({ mission: m, completedOn }: Props) {
  const router = useRouter();
  const [error, setError] = useState(false);
  const [pending, setPending] = useState(false);
  // Garde synchrone : un double clic ne doit envoyer qu'un DELETE.
  const inFlight = useRef(false);
  // Avec cacheComponents, l'accueil quitté reste monté (masqué) : ses effets sont détruits au masquage.
  // Remise à zéro à ce moment-là, sinon au retour les boutons resteraient désactivés ou sans effet.
  useEffect(
    () => () => {
      inFlight.current = false;
      setPending(false);
    },
    [],
  );
  const href = `/missions/${m.id}`;
  const titleId = `mission-${m.id}-titre`;

  /** Efface la partie côté serveur puis ouvre la mission ; `false` si l'effacement échoue. */
  async function resetAndOpen() {
    if (inFlight.current) return;
    inFlight.current = true;
    setError(false);
    setPending(true);
    try {
      const res = await fetch(`/api/missions/${encodeURIComponent(m.id)}/run`, { method: "DELETE" });
      if (!res.ok) throw new Error(String(res.status));
    } catch {
      setError(true);
      setPending(false);
      inFlight.current = false;
      return;
    }
    router.push(href);
  }

  const finished = m.state === "terminee";
  const inProgress = m.run !== null && !m.run.captured;
  const reviewable = finished && m.run?.captured === true;

  return (
    // Carte jouable : sa bordure s'éclaire au survol (les actions ont leur propre survol).
    <Panel
      as="div"
      title={m.title}
      headingLevel={3}
      headingId={titleId}
      className="transition-colors hover:border-brume"
    >
      <p className="text-sm text-brume">Mission {m.order}</p>
      <div className="mt-2 flex items-center gap-3">
        <Badge>{THEMATIQUE_LABEL[m.thematique]}</Badge>
        <span className="flex items-center gap-1.5 text-sm">
          <span className="text-sodium" aria-hidden="true">
            {"●".repeat(m.niveau) + "○".repeat(4 - m.niveau)}
          </span>
          <span className="text-brume">
            <span className="sr-only">Niveau {m.niveau} sur 4 : </span>
            {NIVEAU_LABEL[m.niveau]}
          </span>
        </span>
      </div>
      <p className="mt-3 text-base text-brume">{m.summary}</p>

      {finished || inProgress ? (
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-base">
          {finished ? (
            <>
              <Badge tone="success">✓ Terminée{completedOn ? ` le ${completedOn}` : ""}</Badge>
              <span className="text-papier">{m.xp} XP</span>
              <span className="text-brume">
                Chemins trouvés : {m.paths.found}/{m.paths.total}
              </span>
              {m.fix === "validee" ? (
                <span className="text-signal">Correction ✓</span>
              ) : m.fix === "a-faire" ? (
                <span className="text-sodium">Correction à faire</span>
              ) : null}
            </>
          ) : null}
          {inProgress && m.run ? (
            <span className="text-sodium">
              En cours · {m.run.done}/{m.run.total} objectifs
            </span>
          ) : null}
        </div>
      ) : null}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {inProgress ? (
          <>
            <Button variant="primary" href={href} aria-describedby={titleId}>
              Reprendre
            </Button>
            <RestartButton onConfirm={resetAndOpen} />
          </>
        ) : finished ? (
          <>
            {reviewable ? (
              <Button variant="secondary" href={href} aria-describedby={titleId}>
                Revoir
              </Button>
            ) : null}
            {m.run ? (
              // La partie terminée conservée (« Revoir ») serait effacée : confirmation en deux temps.
              // La réussite et l'XP acquises restent.
              <RestartButton
                onConfirm={resetAndOpen}
                label="Rejouer"
                question="Effacer ta partie terminée et rejouer ?"
                confirmLabel="Oui, rejouer"
                variant="primary"
                disabled={pending}
                aria-describedby={titleId}
              />
            ) : (
              // Rien à effacer : la mission s'ouvre sur une partie neuve.
              <Button variant="primary" href={href} aria-describedby={titleId}>
                Rejouer
              </Button>
            )}
          </>
        ) : (
          <Button variant="primary" href={href} aria-describedby={titleId}>
            Commencer
          </Button>
        )}
      </div>
      {error ? (
        <p role="alert" className="mt-2 text-sm text-alerte">
          {FAILED}
        </p>
      ) : null}
    </Panel>
  );
}
