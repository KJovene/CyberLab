import { Worker } from "node:worker_threads";
import { describe, expect, it } from "vitest";
import { SYNC_BUFFER_BYTES, cancelSyncChannel, createSyncBuffer, serveSyncChannel } from "./sync-channel";

type Result = { ok: true; value: unknown } | { ok: false; cancelled: boolean; message: string };
type Request = { kind: "request"; seq: number; payload: unknown };

/**
 * Lance un vrai worker qui enchaîne les requêtes bloquantes `requests` ;
 * `onRequest` reçoit chaque requête côté principal (thread jamais bloqué).
 */
function runWorker(
  sab: SharedArrayBuffer,
  requests: unknown[],
  onRequest: (req: Request) => void,
): Promise<Result[]> {
  const worker = new Worker(new URL("./sync-channel.fixture.mjs", import.meta.url), {
    workerData: { sab, requests },
    // Le fixture importe sync-channel.ts directement (types retirés par Node) : avertissement sans objet.
    execArgv: ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON"],
  });
  return new Promise((resolve, reject) => {
    worker.on("message", (msg: Request | { kind: "results"; results: Result[] }) => {
      if (msg.kind === "request") onRequest(msg);
      else {
        void worker.terminate();
        resolve(msg.results);
      }
    });
    worker.on("error", reject);
  });
}

describe("sync-channel", () => {
  it("fait l'aller-retour d'un objet JSON entre un worker bloqué et le thread principal", async () => {
    const sab = createSyncBuffer();
    expect(sab.byteLength).toBe(SYNC_BUFFER_BYTES);
    const serve = serveSyncChannel(sab, async (payload) => {
      await new Promise((r) => setTimeout(r, 20)); // réponse asynchrone : le worker attend
      return { echo: payload, accents: "réponse à « Kevin »", n: 42 };
    });
    const results = await runWorker(sab, [{ q: "un" }, { q: "deux" }], (req) => serve(req.seq, req.payload));
    expect(results).toEqual([
      { ok: true, value: { echo: { q: "un" }, accents: "réponse à « Kevin »", n: 42 } },
      { ok: true, value: { echo: { q: "deux" }, accents: "réponse à « Kevin »", n: 42 } },
    ]);
  });

  it("renvoie une erreur explicite quand la réponse dépasse la capacité du tampon", async () => {
    const sab = createSyncBuffer();
    const serve = serveSyncChannel(sab, () => "x".repeat(SYNC_BUFFER_BYTES));
    const [result] = await runWorker(sab, [{ q: "gros" }], (req) => serve(req.seq, req.payload));
    expect(result.ok).toBe(false);
    expect(result).toMatchObject({ cancelled: false });
    expect((result as { message: string }).message).toMatch(/Réponse trop volumineuse/);
  });

  it("transmet l'erreur levée par le gestionnaire", async () => {
    const sab = createSyncBuffer();
    const serve = serveSyncChannel(sab, () => {
      throw new Error("plus de réseau");
    });
    const [result] = await runWorker(sab, [{}], (req) => serve(req.seq, req.payload));
    expect(result).toEqual({ ok: false, cancelled: false, message: "plus de réseau" });
  });

  it("réveille un worker en attente avec une annulation, et ignore la réponse tardive", async () => {
    const sab = createSyncBuffer();
    let late: ((v: unknown) => void) | undefined;
    const serve = serveSyncChannel(sab, () => new Promise((resolve) => (late = resolve)));
    let first = true;
    const results = await runWorker(sab, ["attend", "suivante"], (req) => {
      if (first) {
        first = false;
        serve(req.seq, req.payload);
        cancelSyncChannel(sab);
      } else {
        // La réponse tardive à la requête annulée ne doit pas répondre à la suivante.
        late?.("réponse périmée");
        serveSyncChannel(sab, () => "bonne réponse")(req.seq, req.payload);
      }
    });
    expect(results[0]).toMatchObject({ ok: false, cancelled: true });
    expect(results[1]).toEqual({ ok: true, value: "bonne réponse" });
  });

  it("n'écrit pas d'annulation quand aucune requête n'est en attente", async () => {
    const sab = createSyncBuffer();
    cancelSyncChannel(sab);
    const serve = serveSyncChannel(sab, () => "ok");
    const results = await runWorker(sab, ["a"], (req) => serve(req.seq, req.payload));
    expect(results).toEqual([{ ok: true, value: "ok" }]);
  });
});
