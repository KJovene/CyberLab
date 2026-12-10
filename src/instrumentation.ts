/** Démarrage du serveur Node : voir `src/server/startup.ts`. */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startServer } = await import("./server/startup");
    startServer();
  }
}
