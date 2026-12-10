import { NextResponse } from "next/server";
import { z } from "zod";
import type { MissionDefinition } from "@/engine/game/missionTypes";
import { getMission } from "@/missions";
import { getDb } from "@/server/db/client";
import {
  clearRun,
  getRun,
  isMissionUnlocked,
  MAX_ACTIONS,
  MAX_RUN_BODY_BYTES as MAX_BODY_BYTES,
  ReplayBudgetError,
  RunActionsSchema,
  RunRestartedError,
  saveRun,
} from "@/server/progress";
import { jsonError, readJsonBody } from "@/server/http/readJsonBody";
import { ReplayAbortedError, ReplayBusyError } from "@/server/replay/pool";
import { getCurrentUser, type CurrentUser } from "@/server/session";


/** Date de début de la partie (horloge simulée du navigateur), au format de `Date.toISOString()`. */
const StartedAtSchema = z.iso.datetime().optional();

const TOO_COSTLY = "Cette partie est trop lourde à vérifier.";
/** File des rejeux pleine (503) : délai suggéré avant un nouvel essai, en secondes. */
const BUSY_RETRY_AFTER_S = 2;

/** Une sauvegarde à la fois par utilisateur (le rejeu est coûteux). */
const inFlight = new Set<string>();

type Ctx = { params: Promise<{ id: string }> };

const fail = jsonError;

/** Session + mission + déblocage ; chaque requête est limitée à l'utilisateur de la session. */
type Authorized = { response: Response } | { response?: undefined; user: CurrentUser; def: MissionDefinition };

async function authorize(ctx: Ctx): Promise<Authorized> {
  // Prolonge la session si besoin : le cookie prolongé part avec la réponse (sauvegarde automatique).
  const user = await getCurrentUser({ refresh: true });
  if (!user) return { response: fail("Connexion requise.", 401) };
  const { id } = await ctx.params;
  const def = getMission(id);
  if (!def) return { response: fail("Mission introuvable.", 404) };
  return { user, def };
}

export async function GET(_request: Request, ctx: Ctx) {
  const auth = await authorize(ctx);
  if (auth.response) return auth.response;
  return NextResponse.json(await getRun(getDb(), auth.user.id, auth.def.id));
}

export async function PUT(request: Request, ctx: Ctx) {
  const auth = await authorize(ctx);
  if (auth.response) return auth.response;
  const db = getDb();
  if (!isMissionUnlocked(db, auth.user.id, auth.def)) {
    return fail("Cette mission n'est pas encore débloquée.", 403);
  }

  if (inFlight.has(auth.user.id)) return fail("Une sauvegarde est déjà en cours.", 429);
  inFlight.add(auth.user.id);
  try {
    const read = await readJsonBody(request, MAX_BODY_BYTES);
    if ("response" in read) return read.response;
    const body = read.body;
    const fields = typeof body === "object" && body !== null ? (body as { actions?: unknown; startedAt?: unknown }) : {};
    const raw = fields.actions;
    if (!Array.isArray(raw)) return fail("Le champ « actions » doit être une liste.", 400);
    const started = StartedAtSchema.safeParse(fields.startedAt);
    if (!started.success) return fail("Le champ « startedAt » doit être une date ISO 8601.", 400);
    if (raw.length > MAX_ACTIONS) return fail(`Trop d'actions (${MAX_ACTIONS} au maximum).`, 413);
    const parsed = RunActionsSchema.safeParse(raw);
    if (!parsed.success) return fail("Actions invalides (commande de 500 caractères au maximum).", 400);

    // Seules les actions comptent : le serveur rejoue tout avec le moteur. La date de début n'est retenue
    // qu'à la première sauvegarde, si elle est plausible (voir `saveRun`).
    try {
      const startedAt = started.data === undefined ? null : new Date(started.data);
      return NextResponse.json(await saveRun(db, auth.user.id, auth.def.id, parsed.data, new Date(), { startedAt }));
    } catch (e) {
      if (e instanceof ReplayBudgetError) return fail(TOO_COSTLY, 422);
      // Processus de rejeu arrêté (limite de mémoire, délai dur, mort en cours de rejeu) : même refus, rien n'est écrit.
      if (e instanceof ReplayAbortedError) {
        console.warn(`[cyberlab] Rejeu arrêté (${e.reason}) : mission ${auth.def.id}, utilisateur ${auth.user.id}, ${parsed.data.length} actions.`);
        return fail(TOO_COSTLY, 422);
      }
      // Partie recommencée (autre onglet) pendant le rejeu : rien n'est écrit, ce navigateur n'est plus à jour.
      if (e instanceof RunRestartedError) {
        return NextResponse.json({ error: "Cette partie a été recommencée entre-temps.", code: "restarted" }, { status: 409 });
      }
      // File des rejeux pleine, attente trop longue ou processus de rejeu indisponible.
      if (e instanceof ReplayBusyError) {
        const response = fail("Le serveur est occupé, réessaie dans un instant.", 503);
        response.headers.set("Retry-After", String(BUSY_RETRY_AFTER_S));
        return response;
      }
      console.error("Échec de la sauvegarde d'une partie", e);
      return fail("Erreur interne, réessaie dans un instant.", 500);
    }
  } finally {
    inFlight.delete(auth.user.id);
  }
}

export async function DELETE(_request: Request, ctx: Ctx) {
  const auth = await authorize(ctx);
  if (auth.response) return auth.response;
  await clearRun(getDb(), auth.user.id, auth.def.id);
  return new Response(null, { status: 204 });
}
