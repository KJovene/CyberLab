import { useId, useState, type FormEvent, type InputHTMLAttributes } from "react";
import type { SignInOutcome } from "@/application/SignIn";
import { useServices } from "../services";
import { Button } from "../ui/Button";

const ERRORS: Record<Exclude<SignInOutcome, "signedIn">, string> = {
  invalidEmail: "Saisis une adresse e-mail valide.",
  missingPassword: "Saisis ton mot de passe.",
  refused: "E-mail ou mot de passe incorrect.",
  throttled: "Trop de tentatives. Patiente quelques secondes avant de réessayer.",
  failed: "Une erreur est survenue. Réessaie dans un instant.",
};

function Field({ label, ...input }: { label: string } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block text-base font-bold text-papier">
        {label}
      </label>
      <input
        id={id}
        className="mt-1 block min-h-11 w-full rounded-control border border-trait bg-encre px-3 text-base text-papier"
        required
        {...input}
      />
    </div>
  );
}

/** Formulaire de connexion ; `onSignedIn` est appelé une fois la session ouverte. */
export function SignInForm({ onSignedIn }: { onSignedIn: () => void }) {
  const { signIn } = useServices();
  const [error, setError] = useState<string | null>(null);
  const [isPending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isPending) return;
    const data = new FormData(event.currentTarget);
    setError(null);
    setPending(true);
    const outcome = await signIn.execute(String(data.get("email")), String(data.get("password")));
    if (outcome === "signedIn") {
      onSignedIn();
      return;
    }
    setError(ERRORS[outcome]);
    setPending(false);
  }

  return (
    <form method="post" noValidate onSubmit={onSubmit} className="grid gap-4" aria-busy={isPending || undefined}>
      <Field label="E-mail" name="email" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false} />
      <Field label="Mot de passe" name="password" type="password" autoComplete="current-password" />
      {error && (
        <p role="alert" className="rounded-control border border-alerte px-3 py-2 text-base text-alerte">
          {error}
        </p>
      )}
      <Button type="submit" variant="primary" disabled={isPending} className="w-full">
        {isPending ? "Connexion…" : "Se connecter"}
      </Button>
    </form>
  );
}
