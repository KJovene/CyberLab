import { getCurrentUser } from "@/server/session";
import { UserIcon } from "./icons";
import { NAV_ICON, NAV_LABEL, NAV_STATIC } from "./navClasses";

/** Nom du joueur en bas de la navigation (sous `<Suspense>` : lit la session). Sans session : rien. */
export async function PlayerName() {
  const user = await getCurrentUser();
  if (!user) return null;
  return (
    <p className={NAV_STATIC}>
      <UserIcon className={NAV_ICON} />
      <span className={NAV_LABEL}>{user.username}</span>
    </p>
  );
}
