import type { Timer } from "@/application/ports/Timer";

export class BrowserTimer implements Timer {
  after(delayMs: number, callback: () => void): () => void {
    const id = setTimeout(callback, delayMs);
    return () => clearTimeout(id);
  }
}
