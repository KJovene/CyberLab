import { notFound } from "next/navigation";
import { MissionScreen } from "@/components/mission/MissionScreen";
import { getMission, missions } from "@/missions";

// Les ids sont connus au build (generateStaticParams) ; la navigation peut bloquer pour un id inconnu (404).
export const instant = false;

export function generateStaticParams() {
  return missions.map((m) => ({ id: m.id }));
}

export default async function MissionPage({ params }: PageProps<"/missions/[id]">) {
  const { id } = await params;
  if (!getMission(id)) notFound();
  return <MissionScreen missionId={id} />;
}
