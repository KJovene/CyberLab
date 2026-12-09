import { NextResponse } from "next/server";
import { getDb } from "@/server/db/client";
import { deleteFile, readFile, renameFile, validatePath, writeFile } from "@/server/files";
import { getCurrentUser } from "@/server/session";
import { fail, failFrom, readJsonBody } from "../helpers";

type Ctx = { params: Promise<{ path: string[] }> };

/** Chemin demandé : segments déjà décodés par Next, rejoints puis validés par les fonctions du serveur. */
async function target(ctx: Ctx, refresh: boolean) {
  const user = await getCurrentUser({ refresh });
  if (!user) return { response: fail("Connexion requise.", 401) };
  const { path } = await ctx.params;
  const joined = path.join("/");
  const v = validatePath(joined);
  if (!v.ok) return { response: fail(v.error, 400) };
  return { user, path: joined };
}

export async function GET(_request: Request, ctx: Ctx) {
  const t = await target(ctx, false);
  if (t.response) return t.response;
  const r = await readFile(getDb(), t.user.id, t.path);
  return r.ok ? NextResponse.json(r.file) : failFrom(r);
}

/** Remplace le contenu (crée le fichier s'il n'existe pas). */
export async function PUT(request: Request, ctx: Ctx) {
  const t = await target(ctx, true);
  if (t.response) return t.response;
  const parsed = await readJsonBody(request);
  if ("response" in parsed) return parsed.response;
  const { content } = parsed.body;
  if (typeof content !== "string") return fail("Le champ « content » doit être du texte.", 400);
  const db = getDb();
  const r = await writeFile(db, t.user.id, t.path, content);
  if (!r.ok) return failFrom(r);
  const read = await readFile(db, t.user.id, t.path);
  return NextResponse.json(read.ok ? read.file : { path: t.path }, { status: r.created ? 201 : 200 });
}

/** Renomme : `{ "to": "nouveau/chemin.py" }`. */
export async function PATCH(request: Request, ctx: Ctx) {
  const t = await target(ctx, true);
  if (t.response) return t.response;
  const parsed = await readJsonBody(request);
  if ("response" in parsed) return parsed.response;
  const { to } = parsed.body;
  if (typeof to !== "string") return fail("Le champ « to » doit être un chemin.", 400);
  const r = await renameFile(getDb(), t.user.id, t.path, to);
  return r.ok ? NextResponse.json({ path: r.path }) : failFrom(r);
}

export async function DELETE(_request: Request, ctx: Ctx) {
  const t = await target(ctx, true);
  if (t.response) return t.response;
  const r = await deleteFile(getDb(), t.user.id, t.path);
  return r.ok ? new Response(null, { status: 204 }) : failFrom(r);
}
