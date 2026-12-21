export interface Timer {
  /** Appelle `callback` une fois, dans `delayMs` ; la fonction renvoyée annule cet appel. */
  after(delayMs: number, callback: () => void): () => void;
}
