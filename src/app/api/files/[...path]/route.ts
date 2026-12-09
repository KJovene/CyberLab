import { NextResponse } from "next/server";
import { getDb } from "@/server/db/client";
import { deleteFile, readFile, renameFile, validatePath, writeFile, type FileData } from "@/server/files";
import { getCurrentUser } from "@/server/session";
import { baseVersion, fail, failFrom, readJsonBody } from "../helpers";

type Ctx = { params: Promise<{ path: string[] }> };

/** Chemin demandé : segments déjà décodés par Next, rejoints puis validés par les fonctions du serveur. */
async function target(ctx: Ctx, refresh: boolean) {
  const user = await getCurrentUser({ refresh });
  if (!user) return { response: fail("Connexion requise.", 401) };
  const { path } = await ctx.params;
  const joined = path.join("/");
  const v = validatePath(joined);
  if (!v.ok) return { response: fail(v.error, 400) };
  return { user, path: joined, language: v.language };
}

export async function GET(_request: Request, ctx: Ctx) {
  const t = await target(ctx, false);
  if (t.response) return t.response;
  const r = await readFile(getDb(), t.user.id, t.path);
  return r.ok ? NextResponse.json(r.file) : failFrom(r);
}

/**
 * Remplace le contenu d'un fichier existant (404 s'il n'existe plus : la création passe par POST).
 * `If-Match` : version sur laquelle porte la modification (409 `stale` si le fichier a changé depuis).
 */
export async function PUT(request: Request, ctx: Ctx) {
  const t = await target(ctx, true);
  if (t.response) return t.response;
  const version = baseVersion(request);
  if ("response" in version) return version.response;
  const parsed = await readJsonBody(request);
  if ("response" in parsed) return parsed.response;
  const { content } = parsed.body;
  if (typeof content !== "string") return fail("Le champ « content » doit être du texte.", 400);
  const r = await writeFile(getDb(), t.user.id, t.path, content, { mode: "update", base: version.base });
  if (!r.ok) return failFrom(r);
  // Version produite par cette écriture (une relecture pourrait voir une écriture faite juste après).
  const file: FileData = { path: t.path, language: t.language, content, updatedAt: r.updatedAt };
  return NextResponse.json(file);
}

/** Renomme : `{ "to": "nouveau/chemin.py" }` (`If-Match` : comme PUT ; la version est conservée). */
export async function PATCH(request: Request, ctx: Ctx) {
  const t = await target(ctx, true);
  if (t.response) return t.response;
  const version = baseVersion(request);
  if ("response" in version) return version.response;
  const parsed = await readJsonBody(request);
  if ("response" in parsed) return parsed.response;
  const { to } = parsed.body;
  if (typeof to !== "string") return fail("Le champ « to » doit être un chemin.", 400);
  const r = await renameFile(getDb(), t.user.id, t.path, to, version.base);
  return r.ok ? NextResponse.json({ path: r.path, updatedAt: r.updatedAt }) : failFrom(r);
}

/** Supprime (`If-Match` : comme PUT). */
export async function DELETE(request: Request, ctx: Ctx) {
  const t = await target(ctx, true);
  if (t.response) return t.response;
  const version = baseVersion(request);
  if ("response" in version) return version.response;
  const r = await deleteFile(getDb(), t.user.id, t.path, version.base);
  return r.ok ? new Response(null, { status: 204 }) : failFrom(r);
}
