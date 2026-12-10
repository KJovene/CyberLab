import { Button } from "@/components/ui/Button";
import type { ConflictChoice, ConflictKind } from "./useLibrary";

const TEXT: Record<ConflictKind, { message: string; reload: string; overwrite: string }> = {
  stale: {
    message: "Ce fichier a été modifié ailleurs (autre onglet ou mission) depuis que tu l'as ouvert.",
    reload: "Recharger la version enregistrée",
    overwrite: "Écraser avec ma version",
  },
  missing: {
    message: "Ce fichier a été supprimé ou renommé ailleurs.",
    reload: "Abandonner mes modifications",
    overwrite: "Recréer le fichier avec ma version",
  },
};

/**
 * Conflit du fichier affiché avec la version enregistrée : les modifications restent dans l'éditeur,
 * rien n'est enregistré avant que le joueur choisisse l'une des deux actions.
 */
export function ConflictBar({
  conflict,
  onResolve,
  className = "",
}: {
  conflict: ConflictKind | null;
  onResolve: (choice: ConflictChoice) => void;
  className?: string;
}) {
  if (!conflict) return null;
  const t = TEXT[conflict];
  return (
    <div
      role="alert"
      className={`flex shrink-0 flex-wrap items-center gap-2 border-b border-alerte bg-ardoise px-3 py-2 ${className}`}
    >
      <p className="min-w-0 flex-1 basis-60 text-base text-papier">
        {t.message} Tes modifications sont toujours dans l&apos;éditeur.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => onResolve("reload")}>{t.reload}</Button>
        <Button variant="primary" onClick={() => onResolve("overwrite")}>
          {t.overwrite}
        </Button>
      </div>
    </div>
  );
}
