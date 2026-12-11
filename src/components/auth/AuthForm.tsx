"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, useSyncExternalStore, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { authClient } from "@/lib/auth-client";
import { isValidUsername, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, safeReturnPath } from "@/lib/auth-rules";

type Mode = "connexion" | "inscription";

type AuthError = { status?: number; code?: string; message?: string } | null | undefined;

const GENERIC_ERROR = "Une erreur est survenue. Réessaie dans un instant.";
const USERNAME_RULE = "Le pseudo doit contenir 3 à 24 caractères : lettres, chiffres, _ ou -.";
const PASSWORD_RULE = `Le mot de passe doit contenir au moins ${PASSWORD_MIN_LENGTH} caractères.`;

const SERVER_MESSAGES: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: "E-mail ou mot de passe incorrect.",
  // Ne révèle pas qu'un compte existe déjà avec cet e-mail.
  USER_ALREADY_EXISTS: "Impossible de créer le compte avec ces informations.",
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: "Impossible de créer le compte avec ces informations.",
  USERNAME_IS_ALREADY_TAKEN: "Ce pseudo est déjà pris. Choisis-en un autre.",
  USERNAME_TOO_SHORT: USERNAME_RULE,
  USERNAME_TOO_LONG: USERNAME_RULE,
  INVALID_USERNAME: USERNAME_RULE,
  USERNAME_REQUIRED: USERNAME_RULE,
  PASSWORD_TOO_SHORT: PASSWORD_RULE,
  PASSWORD_TOO_LONG: `Le mot de passe ne doit pas dépasser ${PASSWORD_MAX_LENGTH} caractères.`,
  INVALID_EMAIL: "Saisis une adresse e-mail valide.",
};

function messageFor(error: AuthError): string {
  if (!error) return GENERIC_ERROR;
  if (error.status === 429) return "Trop de tentatives. Patiente quelques secondes avant de réessayer.";
  return (error.code && SERVER_MESSAGES[error.code]) || GENERIC_ERROR;
}

const subscribeNothing = () => () => {};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Fields = { username: string; email: string; password: string; confirm: string };

function validate(mode: Mode, f: Fields): string | null {
  if (mode === "inscription" && !isValidUsername(f.username)) return USERNAME_RULE;
  if (!EMAIL_PATTERN.test(f.email)) return "Saisis une adresse e-mail valide.";
  if (mode === "connexion") return f.password ? null : "Saisis ton mot de passe.";
  if (f.password.length < PASSWORD_MIN_LENGTH) return PASSWORD_RULE;
  if (f.password.length > PASSWORD_MAX_LENGTH) return SERVER_MESSAGES.PASSWORD_TOO_LONG;
  if (f.password !== f.confirm) return "Les deux mots de passe ne correspondent pas.";
  return null;
}

const inputClass =
  "mt-1 block min-h-11 w-full rounded-control border border-trait bg-encre px-3 text-base text-papier";

function Field({
  label,
  hint,
  ...input
}: { label: string; hint?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  const hintId = `${id}-aide`;
  return (
    <div>
      <label htmlFor={id} className="block text-base font-bold text-papier">
        {label}
      </label>
      <input id={id} className={inputClass} aria-describedby={hint ? hintId : undefined} {...input} />
      {hint ? (
        <p id={hintId} className="mt-1 text-sm text-brume">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function AuthForm({ mode, retour }: { mode: Mode; retour?: string }) {
  const router = useRouter();
  const target = safeReturnPath(retour);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  // Avant l'hydratation, l'envoi natif du formulaire est bloqué (bouton désactivé).
  const hydrated = useSyncExternalStore(subscribeNothing, () => true, () => false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    // Champs non contrôlés : ce qui a été saisi avant l'hydratation est conservé.
    const data = new FormData(event.currentTarget);
    const read = (name: keyof Fields) => String(data.get(name) ?? "");
    const f: Fields = {
      username: read("username").trim(),
      email: read("email").trim(),
      password: read("password"),
      confirm: read("confirm"),
    };
    const invalid = validate(mode, f);
    if (invalid) {
      setError(invalid);
      return;
    }
    setError(null);
    setPending(true);
    try {
      const result =
        mode === "connexion"
          ? await authClient.signIn.email({ email: f.email, password: f.password })
          : await authClient.signUp.email({ name: f.username, username: f.username, email: f.email, password: f.password });
      if (result.error) {
        setError(messageFor(result.error));
        setPending(false);
        return;
      }
      router.replace(target);
      router.refresh();
    } catch {
      setError(GENERIC_ERROR);
      setPending(false);
    }
  }

  const otherHref = `${mode === "connexion" ? "/inscription" : "/connexion"}${
    target === "/" ? "" : `?retour=${encodeURIComponent(target)}`
  }`;
  const signUp = mode === "inscription";

  return (
    <form method="post" noValidate onSubmit={onSubmit} className="grid gap-4" aria-busy={pending || undefined}>
      {signUp ? (
        <Field
          label="Pseudo"
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          required
          hint="3 à 24 caractères : lettres, chiffres, _ ou -."
        />
      ) : null}
      <Field
        label="E-mail"
        name="email"
        type="email"
        inputMode="email"
        autoComplete="email"
        autoCapitalize="none"
        spellCheck={false}
        required
      />
      <Field
        label="Mot de passe"
        name="password"
        type="password"
        autoComplete={signUp ? "new-password" : "current-password"}
        required
        hint={signUp ? `Au moins ${PASSWORD_MIN_LENGTH} caractères.` : undefined}
      />
      {signUp ? (
        <Field
          label="Confirmation du mot de passe"
          name="confirm"
          type="password"
          autoComplete="new-password"
          required
        />
      ) : null}

      {error ? (
        <p role="alert" className="rounded-control border border-alerte px-3 py-2 text-base text-alerte">
          {error}
        </p>
      ) : null}

      <Button type="submit" variant="primary" disabled={pending || !hydrated} className="w-full">
        {pending ? (signUp ? "Création du compte…" : "Connexion…") : signUp ? "Créer mon compte" : "Se connecter"}
      </Button>

      <p className="text-base text-brume">
        {signUp ? "Tu as déjà un compte ? " : "Pas encore de compte ? "}
        <Link href={otherHref} className="font-bold text-sodium underline underline-offset-4 transition-colors hover:text-papier hover:decoration-2">
          {signUp ? "Connecte-toi" : "Crée un compte"}
        </Link>
      </p>
    </form>
  );
}
