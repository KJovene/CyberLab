// Côté worker du test de sync-channel (node:worker_threads ; Node retire les types du .ts importé).
import { parentPort, workerData } from "node:worker_threads";
import { SyncCancelledError, SyncChannel } from "./sync-channel.ts";

const channel = new SyncChannel(workerData.sab, (payload, seq) => parentPort.postMessage({ kind: "request", seq, payload }));

const results = [];
for (const payload of workerData.requests) {
  try {
    results.push({ ok: true, value: channel.request(payload) });
  } catch (err) {
    results.push({ ok: false, cancelled: err instanceof SyncCancelledError, message: err.message });
  }
}
parentPort.postMessage({ kind: "results", results });
