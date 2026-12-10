import type { SaveView } from "./useLibrary";

const TEXT: Record<SaveView["state"], string> = {
  idle: "",
  dirty: "Modifications non enregistrées",
  saving: "Enregistrement…",
  saved: "Enregistré",
  error: "",
};

/** État de l'enregistrement automatique du fichier ouvert ; région `status` toujours présente. */
export function SaveIndicator({ save, className = "" }: { save: SaveView; className?: string }) {
  return (
    <p role="status" aria-label="Enregistrement" className={`min-w-0 text-sm ${className}`}>
      {save.state === "error" ? (
        <span className="text-alerte">{save.message}</span>
      ) : (
        <span className="text-brume">{TEXT[save.state]}</span>
      )}
    </p>
  );
}
