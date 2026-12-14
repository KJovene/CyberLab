import { NextResponse } from "next/server";
import { z } from "zod";
import { themeSchema } from "@/lib/themes";
import { getDb } from "@/server/db/client";
import { jsonError, readJsonBody } from "@/server/http/readJsonBody";
import { getSettings, setTheme } from "@/server/settings";
import { getCurrentUser } from "@/server/session";

/** Corps attendu : `{ "theme": "<identifiant>" }`, rien d'autre. */
const MAX_BODY_BYTES = 1024;
const updateSchema = z.strictObject({ theme: themeSchema });

const noStore = { headers: { "Cache-Control": "no-store" } };

/** Paramètres du compte connecté (thème). */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return jsonError("Connexion requise.", 401);
  return NextResponse.json(await getSettings(getDb(), user.id), noStore);
}

/** Change le thème du compte connecté. */
export async function PUT(request: Request) {
  const user = await getCurrentUser({ refresh: true });
  if (!user) return jsonError("Connexion requise.", 401);
  const read = await readJsonBody(request, MAX_BODY_BYTES);
  if ("response" in read) return read.response;
  const parsed = updateSchema.safeParse(read.body);
  if (!parsed.success) return jsonError("Thème inconnu.", 400);
  await setTheme(getDb(), user.id, parsed.data.theme);
  return NextResponse.json({ theme: parsed.data.theme }, noStore);
}
