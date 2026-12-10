export type GameEvent =
  | { type: "command_run"; name: string }
  | { type: "file_read"; host: string; path: string }
  /** Nœud créé (fichier, dossier, lien) par une commande, une redirection ou un déplacement (`mv` : destination). */
  | { type: "file_created"; host: string; path: string }
  /** Fichier existant réécrit ou complété (redirection, `cp` dessus), ou date changée (`touch`). */
  | { type: "file_modified"; host: string; path: string }
  /** Nœud supprimé (`rm`, `rmdir`, `find -delete`) ou déplacé ailleurs (`mv` : source). */
  | { type: "file_deleted"; host: string; path: string }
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
  /** `chmod`, `chown`, `chgrp` réussis : nouvel état du fichier (mode 07777, noms du propriétaire et du groupe). */
  | { type: "perm_changed"; host: string; path: string; mode: number; owner: string; group: string }
  /** Changement d'utilisateur réussi (`su`, `sudo`) sur la machine `host`. */
  | { type: "user_switched"; host: string; from: string; to: string; via: "su" | "sudo" }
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
