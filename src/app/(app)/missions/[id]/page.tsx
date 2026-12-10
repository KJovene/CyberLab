import { randomUUID } from "node:crypto";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { MissionScreen } from "@/components/mission/MissionScreen";
import { getMission, missions } from "@/missions";
import { getDb } from "@/server/db/client";
import { getCompletedIds, getProgress, getRun, isMissionUnlocked } from "@/server/progress";
import { requireUser } from "@/server/session";

// Les ids sont connus au build (generateStaticParams) ; la navigation peut bloquer pour un id inconnu (404).
export const instant = false;

export function generateStaticParams() {
  return missions.map((m) => ({ id: m.id }));
}

/** Partie dynamique (session, déblocage, sauvegarde) : sous `<Suspense>` à cause de `cacheComponents`. */
async function SavedMission({ id }: { id: string }) {
  // Pilote SQLite synchrone : ne jamais l'ouvrir pendant le prérendu.
  await connection();
  const def = getMission(id);
  if (!def) notFound();
  const user = await requireUser(`/missions/${id}`);
  const db = getDb();
  if (!isMissionUnlocked(db, user.id, def)) redirect("/");
  const saved = await getRun(db, user.id, id);
  // Clé = compte + identité de la sauvegarde (ou jeton propre à cette requête pour une partie neuve) :
  // avec cacheComponents la page quittée reste montée ; sans cela, une instance d'un autre compte, ou d'une
  // partie effacée, serait réutilisée avec son état.
  const key = `${user.id}:${saved?.startedAt ?? randomUUID()}`;
  // Sauvegarde illisible : état d'erreur explicite (jamais écrasée d'office), voir MissionScreen.
  return (
    <MissionScreen
      key={key}
      missionId={id}
      initialActions={saved?.readable ? saved.actions : []}
      startedAt={saved?.readable ? saved.startedAt : undefined}
      unreadable={saved?.readable === false}
      progress={getProgress(db, user.id, def)}
      completedIds={[...getCompletedIds(db, user.id)]}
    />
  );
}

export default async function MissionPage({ params }: PageProps<"/missions/[id]">) {
  const { id } = await params;
  if (!getMission(id)) notFound();
  return (
    <Suspense fallback={<div className="h-[100dvh] bg-encre" aria-hidden="true" />}>
      <SavedMission id={id} />
    </Suspense>
  );
}
