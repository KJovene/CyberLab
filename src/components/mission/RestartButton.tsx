"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";

/** « Recommencer » avec confirmation en deux temps ; la confirmation passe à la ligne sur petit écran. */
export function RestartButton({ onConfirm }: { onConfirm: () => void | Promise<void> }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!confirming) {
    return (
      <Button variant="ghost" className="shrink-0" onClick={() => setConfirming(true)}>
        Recommencer
      </Button>
    );
  }
  return (
    <div role="group" aria-label="Confirmer" className="flex w-full flex-wrap items-center gap-2 lg:w-auto">
      <span className="text-base text-papier">Tout effacer et recommencer ?</span>
      <Button
        variant="danger"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await onConfirm();
          } finally {
            setBusy(false);
            setConfirming(false);
          }
        }}
      >
        Oui, recommencer
      </Button>
      <Button variant="secondary" disabled={busy} onClick={() => setConfirming(false)}>
        Annuler
      </Button>
    </div>
  );
}
