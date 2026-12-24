// Charge le module WebAssembly dans Node : les fichiers mêmes que le navigateur reçoit.
import { existsSync, readFileSync } from "node:fs";

const INFRASTRUCTURE = new URL("../../../../../frontend/src/infrastructure/", import.meta.url);

/** Module livré. */
export const loadEngine = () => load("wasm", "backend/scripts/build-wasm.sh");

/** Même module, plus ce que seuls les tests utilisent : `events()`, `disks()`, `crash()` et la mission « essai ». */
export const loadTestingEngine = () => load("wasm-testing", "backend/scripts/build-wasm.sh --testing");

async function load(folder, command) {
  const script = new URL(`${folder}/engine.js`, INFRASTRUCTURE);
  if (!existsSync(script)) throw new Error(`Module absent : lance ${command}`);
  const engine = await import(script);
  engine.initSync({ module: readFileSync(new URL(`${folder}/engine_bg.wasm`, INFRASTRUCTURE)) });
  return engine;
}
