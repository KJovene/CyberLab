"use client";

import { useRouter } from "next/navigation";
import { memo, useEffect, useRef, useState } from "react";
import { RestartButton } from "@/components/mission/RestartButton";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Panel";
import { ETIQUETTES } from "@/catalogue/etiquettes";
import { STATUT_LABEL, type Statut } from "@/catalogue/filters";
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

/** Statut sur la carte : un point de couleur et un texte (pas une pastille, qu'on prendrait pour un bouton). */
const STATUS_DOT: Record<Statut, string> = { nouvelle: "bg-brume", "en-cours": "bg-sodium", terminee: "bg-signal" };
const STATUS_TEXT: Record<Statut, string> = { nouvelle: "text-papier", "en-cours": "text-sodium", terminee: "text-signal" };

type Props = {
  mission: DashboardMission;
  /** Date de réussite déjà formatée côté serveur (JJ/MM/AAAA). */
  completedOn?: string | null;
};

/**
 * Carte de mission : parcours et format (« Bases Linux · 3/6 · Scénario »), thématique, niveau, résumé,
 * étiquettes (4 au plus, outils d'abord), statut (à faire, en cours, terminée), XP et actions associées.
 * Toutes les missions sont ouvertes. Mémorisée : la page Missions se redessine à chaque frappe, les cartes
 * inchangées (mêmes props) non.
 */
export const MissionCard = memo(function MissionCard({ mission: m, completedOn }: Props) {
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
  const status: Statut = finished ? "terminee" : inProgress ? "en-cours" : "nouvelle";

  return (
    // Carte jouable : sa bordure s'éclaire au survol (les actions ont leur propre survol).
    <Panel
      as="div"
      title={m.title}
      headingLevel={3}
      headingId={titleId}
      className="flex flex-col transition-colors hover:border-brume"
    >
      {/* Parcours et format sur une ligne de texte : la rangée thématique / niveau reste sur une seule ligne
          même dans une colonne étroite (le format y passait seul à la ligne). */}
      <p className="text-sm text-brume">
        {parcours
          ? `${parcours.parcours.titre} · ${parcours.position}/${parcours.total} · ${FORMAT_LABEL[m.format]}`
          : FORMAT_LABEL[m.format]}
      </p>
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
      </div>
      {/* Deux lignes au plus : la grille reste dense (le texte entier reste lu par les lecteurs d'écran). */}
      <p className="mt-3 line-clamp-2 text-base text-brume">{m.summary}</p>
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

      {finished ? (
        <p className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-sm">
          <span className="text-brume">
            Chemins trouvés : {m.paths.found}/{m.paths.total}
          </span>
          {m.fix === "validee" ? (
            <span className="text-signal">Correction ✓</span>
          ) : m.fix === "a-faire" ? (
            <span className="text-sodium">Correction à faire</span>
          ) : null}
        </p>
      ) : null}
      {/* Pied : statut et XP (texte, pas une pastille) sur la ligne des actions. */}
      <div data-pied="" className="mt-auto flex flex-wrap items-center justify-between gap-x-3 gap-y-3 pt-4">
        {/* Statut puis XP sur deux lignes courtes : le bouton tient à côté même dans une colonne étroite. */}
        <div className="min-w-0 text-sm">
          <p className="flex items-center gap-1.5">
            <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${STATUS_DOT[status]}`} />
            <span className={STATUS_TEXT[status]}>
              {finished
                ? `${STATUT_LABEL.terminee}${completedOn ? ` le ${completedOn}` : ""}`
                : inProgress && m.run
                  ? `${STATUT_LABEL["en-cours"]} · ${m.run.done}/${m.run.total} objectifs`
                  : STATUT_LABEL.nouvelle}
            </span>
          </p>
          <p className="pl-3.5 text-papier">{finished ? `${m.xp} / ${m.maxXp} XP` : `jusqu'à ${m.maxXp} XP`}</p>
          {finished && inProgress && m.run ? (
            <p className="pl-3.5 text-sodium">{`${STATUT_LABEL["en-cours"]} · ${m.run.done}/${m.run.total} objectifs`}</p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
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
      </div>
      {error ? (
        <p role="alert" className="mt-2 text-sm text-alerte">
          {FAILED}
        </p>
      ) : null}
    </Panel>
  );
});
