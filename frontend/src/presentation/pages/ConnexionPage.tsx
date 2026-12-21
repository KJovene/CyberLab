import { useCallback, useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { safeReturnPath } from "@/domain/returnPath";
import { SignInForm } from "../auth/SignInForm";
import { useServices } from "../services";
import { Logo } from "../ui/Logo";
import { usePageTitle } from "../ui/usePageTitle";

/**
 * Connexion, puis retour à la page demandée (`?retour=`). Un joueur déjà connecté y va directement. Ouverte depuis une
 * mission en cours (`?reconnexion`), elle ne la rouvre pas : une seconde copie, plus ancienne, écraserait la première.
 * Pour changer de compte (`?autre-compte`), le formulaire reste affiché malgré la session.
 */
export function ConnexionPage() {
  usePageTitle("Connexion");
  const { sessions } = useServices();
  const navigate = useNavigate();
  const [parameters] = useSearchParams();
  const target = safeReturnPath(parameters.get("retour"));
  const isReconnection = parameters.has("reconnexion");
  const isSwitching = parameters.has("autre-compte");
  const [isReconnected, setReconnected] = useState(false);

  const onSignedIn = useCallback(() => {
    if (isReconnection) setReconnected(true);
    else void navigate(target, { replace: true });
  }, [isReconnection, navigate, target]);

  useEffect(() => {
    if (isSwitching) return;
    let isCurrent = true;
    sessions.current().then(
      (user) => {
        if (isCurrent && user) onSignedIn();
      },
      // Session illisible (réseau coupé) : le formulaire dira ce qui ne va pas.
      () => {},
    );
    return () => {
      isCurrent = false;
    };
  }, [sessions, onSignedIn, isSwitching]);

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[440px] flex-col justify-center px-4 py-10">
      <p className="mb-6">
        <Logo size="md" />
      </p>
      <div className="rounded-panel border border-trait bg-ardoise p-5 sm:p-6">
        <h1 className="text-[24px] leading-tight font-bold text-papier">Connexion</h1>
        {isReconnected ? (
          <p role="status" className="mt-2 text-base text-papier">
            Tu es reconnecté. Reviens à l&apos;onglet de ta mission : elle va se sauvegarder toute seule.
          </p>
        ) : (
          <>
            <p className="mt-2 mb-6 text-base text-brume">Connecte-toi pour reprendre tes missions là où tu les as laissées.</p>
            <SignInForm onSignedIn={onSignedIn} />
          </>
        )}
      </div>
    </main>
  );
}
