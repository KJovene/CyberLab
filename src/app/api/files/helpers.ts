import { MAX_FILE_BYTES } from "@/lib/limits";
import type { FileError } from "@/server/files";
import { jsonError, readJsonBody as readBody } from "@/server/http/readJsonBody";

export const fail = jsonError;

const STATUS = { invalid: 400, not_found: 404, conflict: 409, too_large: 413 } as const;
export const failFrom = (e: FileError) => fail(e.error, STATUS[e.code]);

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
