import { useEffect, useState } from "react";
import { Navigate, useLocation, useParams } from "react-router";
import type { MissionAccess } from "@/application/LoadMission";
import { loginPath } from "@/domain/returnPath";
import { MissionScreen } from "../mission/MissionScreen";
import { useServices } from "../services";
import { LoadingScreen } from "../ui/LoadingScreen";
import { usePageTitle } from "../ui/usePageTitle";
import { ErrorPage } from "./ErrorPage";
import { NotFoundPage } from "./NotFoundPage";

export function MissionPage() {
  const { id = "" } = useParams();
  // Une autre mission, ou un nouvel essai, repart d'un écran neuf.
  const [attempt, setAttempt] = useState(0);
  return <MissionLoader key={`${id}:${attempt}`} id={id} onRetry={() => setAttempt(attempt + 1)} />;
}

type Loading = { access: MissionAccess } | { error: unknown } | null;

function MissionLoader({ id, onRetry }: { id: string; onRetry: () => void }) {
  usePageTitle();
  const { loadMission } = useServices();
  const { pathname } = useLocation();
  const [loading, setLoading] = useState<Loading>(null);

  useEffect(() => {
    let isCurrent = true;
    const finish = (result: Loading) => {
      if (isCurrent) setLoading(result);
    };
    loadMission.execute(id).then((access) => finish({ access }), (error: unknown) => finish({ error }));
    return () => {
      isCurrent = false;
    };
  }, [loadMission, id]);

  if (!loading) return <LoadingScreen />;
  if ("error" in loading) throw loading.error;
  const { access } = loading;
  switch (access.kind) {
    case "open":
      return <MissionScreen playerId={access.playerId} mission={access.mission} run={access.run} />;
    case "signedOut":
      return <Navigate to={loginPath(pathname)} replace />;
    case "unknown":
      return <NotFoundPage />;
    case "unavailable":
      return <ErrorPage onRetry={onRetry} />;
  }
}
