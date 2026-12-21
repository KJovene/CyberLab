import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { safeReturnPath } from "@/domain/returnPath";
import { SignInForm } from "../auth/SignInForm";
import { useServices } from "../services";
import { Logo } from "../ui/Logo";
import { usePageTitle } from "../ui/usePageTitle";

/** Connexion, puis retour à la page demandée (`?retour=`). Un joueur déjà connecté y va directement. */
export function ConnexionPage() {
  usePageTitle("Connexion");
  const { sessions } = useServices();
  const navigate = useNavigate();
  const [parameters] = useSearchParams();
  const target = safeReturnPath(parameters.get("retour"));
  const [isSignedOut, setSignedOut] = useState(false);

  useEffect(() => {
    let isCurrent = true;
    const proceed = (isSignedIn: boolean) => {
      if (!isCurrent) return;
      if (isSignedIn) void navigate(target, { replace: true });
      else setSignedOut(true);
    };
    // Session illisible (réseau coupé) : le formulaire dira ce qui ne va pas.
    sessions.current().then((user) => proceed(user !== null), () => proceed(false));
    return () => {
      isCurrent = false;
    };
  }, [sessions, navigate, target]);

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[440px] flex-col justify-center px-4 py-10">
      <p className="mb-6">
        <Logo size="md" />
      </p>
      <div className="rounded-panel border border-trait bg-ardoise p-5 sm:p-6">
        <h1 className="text-[24px] leading-tight font-bold text-papier">Connexion</h1>
        <p className="mt-2 mb-6 text-base text-brume">Connecte-toi pour reprendre tes missions là où tu les as laissées.</p>
        {isSignedOut ? (
          <SignInForm onSignedIn={() => void navigate(target, { replace: true })} />
        ) : (
          // Garde la place du formulaire : pas de saut de mise en page.
          <div aria-hidden="true" className="min-h-60" />
        )}
      </div>
    </main>
  );
}
