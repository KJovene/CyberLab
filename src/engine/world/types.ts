import type { GameEvent } from "../events/eventLog";
import type { Vfs } from "./vfs";

export interface HttpRequest {
  method: string;
  path: string;
  query: Record<string, string>;
  headers: Record<string, string>;
  body: string;
  form: Record<string, string>;
}

export interface HttpResponse {
  status: number;
  /** Raison affichée sur la ligne de statut, si elle diffère de la norme (nginx : « Not Allowed »). */
  reason?: string;
  headers: Record<string, string>;
  body: string;
}

export interface ServiceContext {
  host: Host;
  world: World;
  emit: (e: GameEvent) => void;
}

export interface Service {
  port: number;
  protocol: "tcp";
  name: string;
  version: string;
  handleHttp?: (req: HttpRequest, ctx: ServiceContext) => HttpResponse;
}

/**
 * Compte système d'un hôte (connexion SSH, et FTP à venir). `home` : dossier personnel, par défaut
 * `/root` pour root et `/home/<user>` sinon ; les clés autorisées sont lues dans `<home>/.ssh/authorized_keys`.
 */
export interface Account {
  user: string;
  password: string;
  home?: string;
}

export interface Host {
  ip: string;
  hostname: string;
  os: string;
  up: boolean;
  vfs: Vfs;
  services: Service[];
  accounts: Account[];
}

/** `hosts` contient aussi l'attaquant (il répond au ping et apparaît dans un scan du /24). */
export interface World {
  hosts: Host[];
  attacker: Host;
  clock: () => Date;
}
