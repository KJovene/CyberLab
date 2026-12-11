"use client";

import { createContext } from "react";

/** Tiroir de navigation (téléphone) : ouvert depuis le bouton menu de la page affichée. */
export type ShellState = {
  menuOpen: boolean;
  /** `from` : bouton qui ouvre le tiroir, qui reprend le focus à la fermeture (Safari ne le focalise pas au clic). */
  openMenu: (from?: HTMLElement) => void;
};

/** `null` hors de l'application (écrans rendus seuls, tests) : pas de bouton menu. */
export const ShellContext = createContext<ShellState | null>(null);
