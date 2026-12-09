import { NextResponse } from "next/server";
import { getDb } from "@/server/db/client";
import { listFiles, readFile, validatePath, writeFile } from "@/server/files";
import { getCurrentUser } from "@/server/session";
import { fail, failFrom, readJsonBody } from "./helpers";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return fail("Connexion requise.", 401);
  return NextResponse.json({ files: await listFiles(getDb(), user.id) });
}

/** Création d'un fichier : 409 si le chemin existe déjà ou si la limite est atteinte. */
export async function POST(request: Request) {
  const user = await getCurrentUser({ refresh: true });
  if (!user) return fail("Connexion requise.", 401);
  const parsed = await readJsonBody(request);
  if ("response" in parsed) return parsed.response;
  const { path, content = "" } = parsed.body;
  const v = validatePath(path);
  if (!v.ok) return fail(v.error, 400);
  if (typeof content !== "string") return fail("Le contenu doit être du texte.", 400);
  const db = getDb();
  const r = await writeFile(db, user.id, path as string, content, { mode: "create" });
  if (!r.ok) return failFrom(r);
  const read = await readFile(db, user.id, path as string);
  return NextResponse.json(read.ok ? read.file : { path }, { status: 201 });
}
