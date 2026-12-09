"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";

type Props = {
  onConfirm: () => void | Promise<void>;
  label?: string;
  question?: string;
  confirmLabel?: string;
  variant?: "primary" | "ghost";
  disabled?: boolean;
  "aria-describedby"?: string;
};

/**
 * Action destructrice avec confirmation en deux temps (« Recommencer » par défaut, « Rejouer » sur le
 * tableau de bord) ; la confirmation passe à la ligne sur petit écran.
 */
export function RestartButton({
  onConfirm,
  label = "Recommencer",
  question = "Tout effacer et recommencer ?",
  confirmLabel = "Oui, recommencer",
  variant = "ghost",
  disabled = false,
  "aria-describedby": describedBy,
}: Props) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!confirming) {
    return (
      <Button
        variant={variant}
        className="shrink-0"
        disabled={disabled}
        aria-describedby={describedBy}
        onClick={() => setConfirming(true)}
      >
        {label}
      </Button>
    );
  }
  return (
    <div role="group" aria-label="Confirmer" className="flex w-full flex-wrap items-center gap-2 lg:w-auto">
      <span className="text-base text-papier">{question}</span>
      <Button
        variant="danger"
        disabled={busy}
        onClick={async () => {
          if (busy) return;
          setBusy(true);
          try {
            await onConfirm();
          } finally {
            setBusy(false);
            setConfirming(false);
          }
        }}
      >
        {confirmLabel}
      </Button>
      <Button variant="secondary" disabled={busy} onClick={() => setConfirming(false)}>
        Annuler
      </Button>
    </div>
  );
}
