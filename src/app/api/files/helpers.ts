import { NextResponse } from "next/server";
import { MAX_FILE_BYTES } from "@/lib/limits";
import type { FileError } from "@/server/files";
import { jsonError, readJsonBody as readBody } from "@/server/http/readJsonBody";

export const fail = jsonError;

const STATUS = { invalid: 400, not_found: 404, conflict: 409, stale: 409, too_large: 413 } as const;
/** Erreur du service ; un conflit de version porte `code: "stale"` (le client propose recharger / écraser). */
export const failFrom = (e: FileError) =>
  e.code === "stale" ? NextResponse.json({ error: e.error, code: e.code }, { status: STATUS[e.code] }) : fail(e.error, STATUS[e.code]);

/**
 * Version sur laquelle porte une modification : en-tête `If-Match` (valeur `updatedAt` d'un fichier,
 * guillemets facultatifs). Absent : `undefined` (pas de contrôle) ; illisible : réponse 400.
 */
export function baseVersion(request: Request): { base?: string } | { response: Response } {
  const raw = request.headers.get("if-match");
  if (raw === null) return {};
  const base = raw.trim().replace(/^"(.*)"$/, "$1");
  if (Number.isNaN(Date.parse(base))) return { response: fail("En-tête If-Match invalide (version du fichier attendue).", 400) };
  return { base };
}

/** Corps JSON maximal : un fichier de 100 Ko dont chaque octet est échappé (`\u00XX`), plus l'enveloppe. */
const MAX_BODY_BYTES = MAX_FILE_BYTES * 6 + 4096;

/** Corps JSON objet d'une route de fichiers. */
export async function readJsonBody(request: Request): Promise<{ body: Record<string, unknown> } | { response: Response }> {
  const r = await readBody(request, MAX_BODY_BYTES);
  if ("response" in r) return r;
  if (typeof r.body !== "object" || r.body === null || Array.isArray(r.body)) {
    return { response: fail("Corps de requête invalide (objet JSON attendu).", 400) };
  }
  return { body: r.body as Record<string, unknown> };
}
