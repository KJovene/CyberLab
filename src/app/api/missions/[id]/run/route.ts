import { NextResponse } from "next/server";
import type { MissionDefinition } from "@/engine/game/missionTypes";
import { getMission } from "@/missions";
import { getDb } from "@/server/db/client";
import { clearRun, getRun, isMissionUnlocked, MAX_ACTIONS, RunActionsSchema, saveRun } from "@/server/progress";
import { getCurrentUser, type CurrentUser } from "@/server/session";

/** Plafond du corps (2 000 commandes de 500 caractères + enveloppe JSON, avec marge). */
const MAX_BODY_BYTES = 1_500_000;

type Ctx = { params: Promise<{ id: string }> };

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

/** Session + mission + déblocage ; chaque requête est limitée à l'utilisateur de la session. */
type Authorized = { response: Response } | { response?: undefined; user: CurrentUser; def: MissionDefinition };

async function authorize(ctx: Ctx): Promise<Authorized> {
  const user = await getCurrentUser();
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

  const tooBig = () => fail("Requête trop volumineuse.", 413);
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return tooBig();
  const text = await request.text();
  if (Buffer.byteLength(text) > MAX_BODY_BYTES) return tooBig();

  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return fail("Corps de requête invalide (JSON attendu).", 400);
  }
  const raw = typeof body === "object" && body !== null ? (body as { actions?: unknown }).actions : undefined;
  if (!Array.isArray(raw)) return fail("Le champ « actions » doit être une liste.", 400);
  if (raw.length > MAX_ACTIONS) return fail(`Trop d'actions (${MAX_ACTIONS} au maximum).`, 413);
  const parsed = RunActionsSchema.safeParse(raw);
  if (!parsed.success) return fail("Actions invalides (commande de 500 caractères au maximum).", 400);

  // Seules les actions comptent : le serveur rejoue tout avec le moteur.
  return NextResponse.json(await saveRun(db, auth.user.id, auth.def.id, parsed.data, new Date()));
}

export async function DELETE(_request: Request, ctx: Ctx) {
  const auth = await authorize(ctx);
  if (auth.response) return auth.response;
  await clearRun(getDb(), auth.user.id, auth.def.id);
  return new Response(null, { status: 204 });
}
