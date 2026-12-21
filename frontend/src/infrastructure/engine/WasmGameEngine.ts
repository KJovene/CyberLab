import type { GameEngine, GameSessionPort } from "@/application/ports/GameEngine";
import type { SavedAction } from "@/domain/generated";

/** Ce que l'adaptateur utilise du module écrit par `backend/scripts/build-wasm.sh`. */
export type EngineModule = Pick<typeof import("../wasm/engine"), "GameSession" | "__wbg_reset_state">;

/** Télécharge et démarre le module livré ; il a son propre fichier, demandé à la première mission seulement. */
export async function loadShippedModule(): Promise<EngineModule> {
  const engine = await import("../wasm/engine");
  await engine.default();
  return engine;
}

/** Moteur Rust compilé en WebAssembly. Le module est chargé une fois, puis gardé. */
export class WasmGameEngine implements GameEngine {
  readonly #loadModule: () => Promise<EngineModule>;
  #module: EngineModule | null = null;

  constructor(loadModule: () => Promise<EngineModule>) {
    this.#loadModule = loadModule;
  }

  async load(): Promise<void> {
    this.#module ??= await this.#loadModule();
  }

  create(missionId: string, startedAt: string): GameSessionPort {
    return this.#loaded().GameSession.create(missionId, startedAt);
  }

  restore(missionId: string, startedAt: string, actions: readonly SavedAction[]): GameSessionPort {
    return this.#loaded().GameSession.restore(missionId, startedAt, actions);
  }

  /** Instance neuve du module déjà téléchargé. */
  async reset(): Promise<void> {
    this.#loaded().__wbg_reset_state();
  }

  #loaded(): EngineModule {
    if (!this.#module) throw new Error("Moteur utilisé avant d'être chargé.");
    return this.#module;
  }
}
