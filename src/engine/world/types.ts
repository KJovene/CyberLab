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
 * Compte système d'un hôte (connexion SSH et FTP, `su`, `sudo`). `home` : dossier personnel, par défaut
 * `/root` pour root et `/home/<user>` sinon ; les clés autorisées sont lues dans `<home>/.ssh/authorized_keys`.
 * `uid`/`gid` : attribués dans l'ordre des comptes à partir de 1000 s'ils sont absents (groupe personnel
 * du même numéro) ; `groups` : groupes supplémentaires (noms, créés s'ils n'existent pas) ; `shell` :
 * `/bin/bash` par défaut. `/etc/passwd`, `/etc/group` et `/etc/shadow` sont générés depuis ces comptes.
 */
export interface Account {
  user: string;
  password: string;
  home?: string;
  uid?: number;
  gid?: number;
  groups?: string[];
  shell?: string;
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
