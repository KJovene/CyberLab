import { connection, NextResponse } from "next/server";

/**
 * Santé du serveur (contrôle de Docker) : rendue à chaque requête, sans session ni base de données
 * ni effet de bord. Exclue du contrôle de session par `src/proxy.ts`.
 */
export async function GET() {
  await connection();
  return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
