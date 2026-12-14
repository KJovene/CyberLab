import { fixHttp } from "../game/fix";
import type { MissionDefinition } from "../game/missionTypes";
import { createHttpService } from "../services/http";
import { readText } from "../world/readText";
import type { HttpResponse, Service } from "../world/types";
import { Vfs } from "../world/vfs";
import { makeTestWorld } from "./fixtures";

export const FIX_TARGET = "10.10.0.10";
export const FIX_SECRET = "CYBERLAB{fichier_expose}";
export const SITE_CONF = "/etc/site.conf";
export const INDEX = "/var/www/html/index.html";
export const SITE_CONF_ORIGINAL = "# Configuration du site\n";
export const INDEX_ORIGINAL = "<h1>Bienvenue</h1>\n";
export const GOOD_FIX = "deny /secret.txt\n";
export const REFERENCE_FIX = "deny /secret.txt\nheader X-Frame-Options: DENY\n";

/**
 * Service HTTP configuré par `/etc/site.conf` (relu à chaque requête) : `deny <préfixe>` → 403,
 * `header <Nom>: <valeur>` → en-tête ajouté aux réponses.
 */
function siteService(): Service {
  const base = createHttpService({ version: "nginx 1.18.0" });
  return {
    ...base,
    handleHttp(req, ctx) {
      const deny: string[] = [];
      const extra: Record<string, string> = {};
      for (const line of (readText(ctx.host, SITE_CONF) ?? "").split("\n")) {
        const d = /^deny\s+(\/\S*)$/.exec(line.trim());
        if (d) deny.push(d[1]);
        const h = /^header\s+([A-Za-z-]+):\s*(.+)$/.exec(line.trim());
        if (h) extra[h[1]] = h[2];
      }
      const res: HttpResponse = deny.some((p) => req.path.startsWith(p))
        ? { status: 403, headers: { "Content-Type": "text/html" }, body: "403 Forbidden\n" }
        : base.handleHttp!(req, ctx);
      return { ...res, headers: { ...res.headers, ...extra } };
    },
  };
}

/**
 * Mission factice pour la phase de correction : `/secret.txt` servi en HTTP (le flag).
 * Attaque : le lire ; fonctionnel : `/` répond 200 avec « Bienvenue » ; renforcement : `X-Frame-Options`.
 */
export function makeFixMission(): MissionDefinition {
  return {
    id: "fichier-expose",
    order: 9,
    title: "Fichier exposé",
    thematique: "web",
    niveau: 1,
    format: "scenario",
    etiquettes: ["http"],
    xp: 100,
    summary: "s",
    briefing: "b",
    scope: [FIX_TARGET],
    objectives: [
      {
        id: "flag",
        label: "Valider le flag",
        isDone: (ev) => ev.some((e) => e.type === "flag_submitted" && e.correct),
        hints: ["h1", "h2", "h3"],
      },
    ],
    flag: FIX_SECRET,
    paths: [
      {
        id: "lecture-directe",
        label: "Lecture directe",
        category: "Fichier exposé",
        achieved: (ev) => ev.some((e) => e.type === "http_request" && e.path === "/secret.txt" && e.status === 200),
      },
    ],
    debrief: "d",
    createWorld: (clock) => {
      const world = makeTestWorld(clock);
      const target = world.hosts[1];
      target.vfs = Vfs.fromRecord({
        [INDEX]: INDEX_ORIGINAL,
        "/var/www/html/secret.txt": `${FIX_SECRET}\n`,
        [SITE_CONF]: SITE_CONF_ORIGINAL,
      });
      target.services = [siteService()];
      return world;
    },
    correction: {
      files: [
        { host: FIX_TARGET, path: SITE_CONF, label: "Configuration du site", language: "ini" },
        { host: FIX_TARGET, path: INDEX, label: "Page d'accueil", language: "html" },
      ],
      attacks: [
        {
          id: "lecture-secret",
          label: "Lire /secret.txt",
          category: "Fichier exposé",
          check: (world, events) => {
            const res = fixHttp(world, events, FIX_TARGET, { path: "/secret.txt" });
            return { passed: !res || res.status !== 200 || !res.body.includes(FIX_SECRET), detail: res ? `HTTP ${res.status}` : undefined };
          },
        },
      ],
      functional: [
        {
          id: "accueil",
          label: "La page d'accueil répond",
          category: "Site web",
          check: (world, events) => {
            const res = fixHttp(world, events, FIX_TARGET, { path: "/" });
            return { passed: res?.status === 200 && res.body.includes("Bienvenue") };
          },
        },
      ],
      hardening: [
        {
          id: "x-frame-options",
          label: "En-tête X-Frame-Options",
          category: "En-têtes de sécurité",
          check: (world, events) => {
            const value = fixHttp(world, events, FIX_TARGET, { path: "/" })?.headers["X-Frame-Options"];
            return { passed: value === "DENY" || value === "SAMEORIGIN" };
          },
        },
      ],
      explanation: "Interdis l'accès à /secret.txt dans la configuration du site.",
      reference: [{ host: FIX_TARGET, path: SITE_CONF, content: REFERENCE_FIX }],
    },
  };
}
