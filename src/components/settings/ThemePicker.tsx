"use client";

import { useId, useRef, useState, useSyncExternalStore } from "react";
import { themes, type ThemeId, type ThemeInfo } from "@/lib/themes";
import { chooseTheme, currentTheme, subscribe } from "./theme-client";

type Status = "idle" | "saving" | "saved" | "error";

const MESSAGES: Record<Status, string> = {
  idle: "",
  saving: "Enregistrement…",
  saved: "Thème enregistré sur ton compte.",
  error: "Thème appliqué sur cet appareil, mais pas enregistré sur ton compte. Vérifie ta connexion puis choisis-le à nouveau.",
};

/**
 * Choix du thème : un bouton radio par thème (flèches du clavier pour passer de l'un à l'autre), chacun
 * avec un aperçu rendu dans ses propres couleurs (`data-theme` sur l'aperçu redéfinit les jetons), rangés en
 * deux sous-groupes titrés « Sombres » et « Clairs ».
 * Le choix s'applique tout de suite et s'enregistre sur le compte.
 * `initialTheme` : thème du compte, pour le rendu serveur ; ensuite le thème affiché fait foi.
 */
export function ThemePicker({ initialTheme }: { initialTheme: ThemeId }) {
  const selected = useSyncExternalStore(subscribe, currentTheme, () => initialTheme);
  const [status, setStatus] = useState<Status>("idle");
  const headingId = useId();
  // Seul le dernier choix met à jour le message (les enregistrements se terminent dans l'ordre).
  const latest = useRef(0);

  const choose = async (theme: ThemeId) => {
    const n = ++latest.current;
    setStatus("saving");
    const saved = await chooseTheme(theme);
    if (n === latest.current) setStatus(saved ? "saved" : "error");
  };

  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} className="text-lg font-bold text-papier">
        Thème
      </h2>
      <p className="mt-1 max-w-prose text-base text-brume">
        Le thème suit ton compte : tu le retrouves sur tous tes appareils.
      </p>
      {/* Message d'enregistrement juste sous l'intro : visible dès le choix, sans descendre la liste. */}
      <p
        role="status"
        className={`mt-3 min-h-6 text-base ${status === "error" ? "text-alerte" : "text-brume"}`}
      >
        {MESSAGES[status]}
      </p>
      {/* Un seul groupe de boutons radio (même `name`) : les flèches passent aussi d'un sous-groupe à l'autre. */}
      <div role="radiogroup" aria-labelledby={headingId} className="mt-4 flex flex-col gap-6">
        {GROUPS.map((group) => (
          <ThemeGroup key={group.scheme} title={group.title}>
            {themes
              .filter((theme) => theme.colorScheme === group.scheme)
              .map((theme) => (
                <ThemeTile key={theme.id} theme={theme} checked={selected === theme.id} onChoose={choose} />
              ))}
          </ThemeGroup>
        ))}
      </div>
    </section>
  );
}

/** Thèmes rangés selon leur schéma de couleurs, sombres d'abord (le thème par défaut est sombre). */
const GROUPS: { scheme: ThemeInfo["colorScheme"]; title: string }[] = [
  { scheme: "dark", title: "Sombres" },
  { scheme: "light", title: "Clairs" },
];

function ThemeGroup({ title, children }: { title: string; children: React.ReactNode }) {
  const titleId = useId();
  return (
    <div role="group" aria-labelledby={titleId}>
      <h3 id={titleId} className="text-base font-bold text-brume">
        {title}
      </h3>
      <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">{children}</div>
    </div>
  );
}

function ThemeTile({
  theme,
  checked,
  onChoose,
}: {
  theme: ThemeInfo;
  checked: boolean;
  onChoose: (theme: ThemeId) => void;
}) {
  const nameId = useId();
  const descriptionId = useId();
  return (
    <label
      className={`flex cursor-pointer flex-col gap-3 rounded-panel border-2 p-3 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-sodium ${
        checked ? "border-sodium bg-ardoise hover:bg-trait/40" : "border-trait bg-ardoise hover:border-brume hover:bg-trait/20"
      }`}
    >
      <input
        type="radio"
        name="theme"
        value={theme.id}
        checked={checked}
        onChange={() => onChoose(theme.id)}
        aria-labelledby={nameId}
        aria-describedby={descriptionId}
        className="sr-only"
      />
      <ThemePreview id={theme.id} />
      <span className="flex items-baseline justify-between gap-2">
        <span id={nameId} className="text-base font-bold text-papier">
          {theme.name}
        </span>
        {checked ? (
          <span aria-hidden="true" className="text-sm font-bold text-sodium">
            ✓ Choisi
          </span>
        ) : null}
      </span>
      <span id={descriptionId} className="-mt-2 text-sm text-brume">
        {theme.description}
      </span>
    </label>
  );
}

/**
 * Miniature d'un écran de mission dans les couleurs du thème : fond, panneau, textes, deux lignes de code
 * colorées comme dans l'éditeur, action principale, succès et erreur.
 */
function ThemePreview({ id }: { id: ThemeId }) {
  return (
    <span
      aria-hidden="true"
      data-theme={id}
      data-theme-preview=""
      className="block rounded-control border border-trait bg-encre p-2"
    >
      <span className="block rounded-control border border-trait bg-ardoise px-2 py-1.5">
        <span className="block text-sm font-bold text-papier">Objectif</span>
        <span className="block truncate text-sm text-brume">Trouve les services ouverts.</span>
        <span className="mt-1 block truncate whitespace-pre font-mono text-sm text-papier">
          <span className="text-code-mot">def</span> <span className="font-bold text-code-fonction">scan</span>(hote:{" "}
          <span className="text-code-type">str</span>):
        </span>
        <span className="block truncate whitespace-pre font-mono text-sm text-papier">
          {"  "}
          <span className="text-code-mot">return</span> <span className="text-code-chaine">&quot;ok&quot;</span>,{" "}
          <span className="text-code-nombre">22</span> <span className="italic text-code-commentaire"># vu</span>
        </span>
      </span>
      <span className="mt-2 flex items-center gap-2">
        <span className="rounded-control bg-sodium px-2 py-0.5 text-sm font-bold text-encre">Valider</span>
        <span className="truncate text-sm text-signal">Réussi</span>
        <span className="truncate text-sm text-alerte">Refusé</span>
      </span>
    </span>
  );
}
