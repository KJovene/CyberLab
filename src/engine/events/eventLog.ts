export type GameEvent =
  | { type: "command_run"; name: string }
  | { type: "file_read"; host: string; path: string }
  | { type: "host_discovered"; host: string }
  | { type: "port_discovered"; host: string; port: number }
  | {
      type: "http_request";
      host: string;
      port: number;
      method: string;
      path: string;
      status: number;
    }
  /** `method` (ssh) : méthode acceptée par sshd, comme dans son journal (« Accepted publickey/password for… »). */
  | { type: "login_success"; host: string; service: string; user: string; method?: "password" | "publickey" }
  | { type: "flag_submitted"; correct: boolean }
  | { type: "hint_used"; objectiveId: string; level: number };

export class EventLog {
  private events: GameEvent[] = [];
  private listeners = new Set<(e: GameEvent) => void>();

  emit(e: GameEvent): void {
    this.events.push(e);
    for (const fn of [...this.listeners]) fn(e);
  }

  all(): readonly GameEvent[] {
    return this.events;
  }

  some(pred: (e: GameEvent) => boolean): boolean {
    return this.events.some(pred);
  }

  subscribe(fn: (e: GameEvent) => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }
}
