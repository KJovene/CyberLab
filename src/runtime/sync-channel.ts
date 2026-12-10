/**
 * Canal synchrone worker → thread principal sur un `SharedArrayBuffer`.
 *
 * Le worker (qui exécute le script et peut se bloquer) envoie sa requête par `postMessage`
 * puis attend avec `Atomics.wait` ; le thread principal (jamais bloqué) calcule la réponse,
 * l'écrit en JSON dans le tampon et réveille le worker avec `Atomics.notify`.
 *
 * Disposition du tampon : en-tête `Int32Array` de 4 cases (état, longueur, numéro de requête,
 * réservé) puis les octets UTF-8 de la réponse.
 * - état `IDLE` (1) : aucune requête en attente (valeur initiale, et après chaque réponse) ;
 * - état `WAITING` (0) : le worker attend la réponse à la requête n° `seq`.
 * Le principal n'écrit une réponse que si l'état est `WAITING` et le numéro inchangé : une réponse
 * tardive (requête annulée par « Arrêter ») ne répond jamais à une requête plus récente.
 *
 * Ce module n'importe rien : il est aussi chargé tel quel (types retirés) par un worker Node dans les tests.
 */

/** Taille du tampon du canal synchrone (en-tête compris) : 1 Mio. */
export const SYNC_BUFFER_BYTES = 1024 * 1024;

const HEADER_BYTES = 16;
const STATE = 0;
const LENGTH = 1;
const SEQ = 2;
const WAITING = 0;
const IDLE = 1;

/** Réponse écrite dans le tampon. */
export type SyncEnvelope = { ok: true; value: unknown } | { ok: false; error: string } | { cancelled: true };

/** Levée côté worker quand la requête est annulée (« Arrêter ») avant d'avoir reçu sa réponse. */
export class SyncCancelledError extends Error {
  constructor() {
    super("Requête annulée.");
    this.name = "SyncCancelledError";
  }
}

const header = (sab: SharedArrayBuffer) => new Int32Array(sab, 0, HEADER_BYTES / 4);

/** Tampon du canal, initialisé (aucune requête en attente). */
export function createSyncBuffer(bytes: number = SYNC_BUFFER_BYTES): SharedArrayBuffer {
  const sab = new SharedArrayBuffer(bytes);
  Atomics.store(header(sab), STATE, IDLE);
  return sab;
}

/** Côté worker : ouvre une requête (état `WAITING`) et renvoie son numéro. */
export function beginSyncRequest(sab: SharedArrayBuffer): number {
  const h = header(sab);
  const seq = (Atomics.load(h, SEQ) + 1) | 0;
  Atomics.store(h, SEQ, seq);
  Atomics.store(h, STATE, WAITING);
  return seq;
}

/** Côté worker : lit la réponse écrite par le principal. */
export function readSyncResponse(sab: SharedArrayBuffer): SyncEnvelope {
  const length = Atomics.load(header(sab), LENGTH);
  // Copie : TextDecoder refuse une vue sur un SharedArrayBuffer dans les navigateurs.
  const bytes = new Uint8Array(sab, HEADER_BYTES, length).slice();
  return JSON.parse(new TextDecoder().decode(bytes)) as SyncEnvelope;
}

function writeResponse(sab: SharedArrayBuffer, envelope: SyncEnvelope): void {
  const h = header(sab);
  const capacity = sab.byteLength - HEADER_BYTES;
  let bytes = new TextEncoder().encode(JSON.stringify(envelope));
  if (bytes.length > capacity) {
    const error = `Réponse trop volumineuse pour le canal synchrone (${bytes.length} octets, maximum ${capacity}).`;
    bytes = new TextEncoder().encode(JSON.stringify({ ok: false, error } satisfies SyncEnvelope));
  }
  new Uint8Array(sab, HEADER_BYTES, bytes.length).set(bytes);
  Atomics.store(h, LENGTH, bytes.length);
  Atomics.store(h, STATE, IDLE);
  Atomics.notify(h, STATE);
}

/** Côté worker : requêtes bloquantes. `post` transmet la requête (et son numéro) au principal. */
export class SyncChannel {
  private readonly sab: SharedArrayBuffer;
  private readonly post: (payload: unknown, seq: number) => void;

  constructor(sab: SharedArrayBuffer, post: (payload: unknown, seq: number) => void) {
    this.sab = sab;
    this.post = post;
  }

  /** Bloque le worker jusqu'à la réponse. Lève l'erreur du gestionnaire, ou `SyncCancelledError`. */
  request(payload: unknown): unknown {
    const seq = beginSyncRequest(this.sab);
    this.post(payload, seq);
    const h = header(this.sab);
    while (Atomics.load(h, STATE) === WAITING) Atomics.wait(h, STATE, WAITING);
    const envelope = readSyncResponse(this.sab);
    if ("cancelled" in envelope) throw new SyncCancelledError();
    if (!envelope.ok) throw new Error(envelope.error);
    return envelope.value;
  }
}

/**
 * Côté principal : renvoie la fonction à appeler pour chaque requête reçue du worker
 * (`seq` = numéro transmis avec la requête). La réponse du gestionnaire (synchrone ou promesse)
 * est écrite si la requête attend toujours ; une exception devient une erreur côté worker.
 */
export function serveSyncChannel(
  sab: SharedArrayBuffer,
  handler: (payload: unknown) => unknown,
): (seq: number, payload: unknown) => void {
  return (seq, payload) => {
    const h = header(sab);
    const respond = (envelope: SyncEnvelope) => {
      if (Atomics.load(h, STATE) !== WAITING || Atomics.load(h, SEQ) !== seq) return;
      writeResponse(sab, envelope);
    };
    Promise.resolve()
      .then(() => handler(payload))
      .then(
        (value) => respond({ ok: true, value }),
        (err: unknown) => respond({ ok: false, error: err instanceof Error ? err.message : String(err) }),
      );
  };
}

/** Côté principal : réveille le worker s'il attend une réponse (« Arrêter »). */
export function cancelSyncChannel(sab: SharedArrayBuffer): void {
  if (Atomics.load(header(sab), STATE) === WAITING) writeResponse(sab, { cancelled: true });
}
