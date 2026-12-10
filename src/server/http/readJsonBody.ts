import "server-only";
import { NextResponse } from "next/server";

/** Réponse JSON d'erreur (message en français). */
export const jsonError = (error: string, status: number) => NextResponse.json({ error }, { status });

/**
 * Lit le corps JSON d'une requête de modification : type `application/json` exigé (415 sinon),
 * plafond `maxBytes` vérifié d'abord sur `Content-Length`, puis pendant la lecture du flux (qui
 * s'arrête dès que le plafond est franchi : un corps sans longueur annoncée n'est jamais tamponné en entier).
 * Renvoie la valeur analysée (de n'importe quel type JSON) ou la réponse d'erreur à renvoyer.
 */
export async function readJsonBody(request: Request, maxBytes: number): Promise<{ body: unknown } | { response: Response }> {
  const type = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (type !== "application/json") return { response: jsonError("Type de contenu non pris en charge (application/json attendu).", 415) };

  const tooBig = () => ({ response: jsonError("Requête trop volumineuse.", 413) });
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) return tooBig();

  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = request.body?.getReader();
  try {
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel().catch(() => {});
        return tooBig();
      }
      chunks.push(value);
    }
  } catch {
    return { response: jsonError("Requête interrompue ou illisible.", 400) };
  }
  const text = new TextDecoder().decode(Buffer.concat(chunks));
  try {
    return { body: JSON.parse(text) };
  } catch {
    return { response: jsonError("Corps de requête invalide (JSON attendu).", 400) };
  }
}
