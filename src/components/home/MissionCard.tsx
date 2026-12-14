"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { RestartButton } from "@/components/mission/RestartButton";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Panel";
import { ETIQUETTES } from "@/catalogue/etiquettes";
import { STATUT_LABEL } from "@/catalogue/filters";
import { parcoursOf } from "@/catalogue/parcours";
import { FORMAT_LABEL, NIVEAU_LABEL, THEMATIQUE_LABEL } from "@/catalogue/thematiques";
import type { DashboardMission } from "@/server/progress";

const FAILED = "Impossible d'effacer la partie — vérifie ta connexion et réessaie.";

/** Étiquettes affichées sur une carte, au plus ; les suivantes sont seulement comptées. */
const MAX_ETIQUETTES = 4;

/** Rang de chaque étiquette : outils d'abord (plus concrets), puis notions, dans l'ordre du vocabulaire. */
const ETIQUETTE_RANK = new Map(
  [...ETIQUETTES.filter((e) => e.type === "outil"), ...ETIQUETTES.filter((e) => e.type === "notion")].map((e, i) => [e.id, i]),
);
const ETIQUETTE_LABEL = new Map(ETIQUETTES.map((e) => [e.id, e.label]));

type Props = {
  mission: DashboardMission;
  /** Date de réussite déjà formatée côté serveur (JJ/MM/AAAA). */
  completedOn?: string | null;
};

/**
 * Carte de mission : parcours (« Bases Linux · 3/6 »), thématique, niveau, format, résumé, étiquettes (4 au
 * plus, outils d'abord), statut (à faire, en cours, terminée), XP et actions associées. Toutes les missions
 * sont ouvertes.
 */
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
  const parcours = parcoursOf(m.id);
  const etiquettes = [...m.etiquettes].sort((a, b) => (ETIQUETTE_RANK.get(a) ?? 0) - (ETIQUETTE_RANK.get(b) ?? 0));
  const hidden = etiquettes.length - MAX_ETIQUETTES;

  return (
    // Carte jouable : sa bordure s'éclaire au survol (les actions ont leur propre survol).
    <Panel
      as="div"
      title={m.title}
      headingLevel={3}
      headingId={titleId}
      className="transition-colors hover:border-brume"
    >
      {parcours ? (
        <p className="text-sm text-brume">{`${parcours.parcours.titre} · ${parcours.position}/${parcours.total}`}</p>
      ) : null}
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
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
        <span className="text-sm text-brume">{FORMAT_LABEL[m.format]}</span>
      </div>
      <p className="mt-3 text-base text-brume">{m.summary}</p>
      {etiquettes.length > 0 ? (
        <ul aria-label="Étiquettes" className="mt-3 flex flex-wrap gap-1.5">
          {etiquettes.slice(0, MAX_ETIQUETTES).map((id) => (
            <li key={id} className="rounded-control bg-trait/25 px-2 py-0.5 text-sm text-papier">
              {ETIQUETTE_LABEL.get(id) ?? id}
            </li>
          ))}
          {hidden > 0 ? (
            <li className="px-1 py-0.5 text-sm text-brume">
              <span aria-hidden="true">+{hidden}</span>
              <span className="sr-only">{`et ${hidden} ${hidden > 1 ? "autres" : "autre"}`}</span>
            </li>
          ) : null}
        </ul>
      ) : null}

      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-base">
        {!finished && !inProgress ? <Badge>{STATUT_LABEL.nouvelle}</Badge> : null}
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
