import { NextResponse } from "next/server";
import { MAX_FILE_BYTES } from "@/lib/limits";
import type { FileError } from "@/server/files";

export const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

const STATUS = { invalid: 400, not_found: 404, conflict: 409, too_large: 413 } as const;
export const failFrom = (e: FileError) => fail(e.error, STATUS[e.code]);

/** Corps JSON maximal : un fichier de 100 Ko dont chaque octet est échappé (`\u00XX`), plus l'enveloppe. */
const MAX_BODY_BYTES = MAX_FILE_BYTES * 6 + 4096;

/** Lit un corps JSON objet, plafond vérifié avant l'analyse. */
export async function readJsonBody(request: Request): Promise<{ body: Record<string, unknown> } | { response: Response }> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return { response: fail("Requête trop volumineuse.", 413) };
  const text = await request.text().catch(() => null);
  if (text === null) return { response: fail("Requête interrompue ou illisible.", 400) };
  if (Buffer.byteLength(text) > MAX_BODY_BYTES) return { response: fail("Requête trop volumineuse.", 413) };
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return { response: fail("Corps de requête invalide (JSON attendu).", 400) };
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { response: fail("Corps de requête invalide (objet JSON attendu).", 400) };
  }
  return { body: body as Record<string, unknown> };
}
