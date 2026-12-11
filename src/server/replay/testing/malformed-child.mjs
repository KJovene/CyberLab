// Processus de rejeu fautif POUR LES TESTS UNIQUEMENT : après « ready », répond au rejeu par un message mal
// formé selon le mode (argument). Vérifie que le pool ne lève jamais d'exception et ne laisse aucun rejeu
// sans réponse.
const mode = process.argv[2];
const RESULT = {
  done: 0,
  total: 5,
  captured: false,
  hintsUsed: 0,
  paths: [],
  fix: { validated: false, revealed: false, revealedBeforeValidation: false, hardening: 0 },
};
process.on("message", (m) => {
  const send = (x) => process.send(x);
  if (mode === "garbage") ["hello", 42, [1, 2], {}].forEach(send);
  if (mode === "null") send(null);
  if (mode === "wrongid") send({ type: "result", id: 999999, ok: true, result: RESULT });
  if (mode === "okNoResult") send({ type: "result", id: m.id, ok: true });
  if (mode === "badResult") send({ type: "result", id: m.id, ok: true, result: { ...RESULT, paths: [1], done: "5" } });
  if (mode === "okNotBoolean") send({ type: "result", id: m.id, ok: "yes", result: RESULT });
  if (mode === "badError") send({ type: "result", id: m.id, ok: false, kind: "error", message: { toString: 1 }, stack: 5 });
  if (mode === "unknownKind") send({ type: "result", id: m.id, ok: false, kind: "boom", message: "x" });
  // Inondation de « ready » répétés, puis une réponse correcte : ignorés, le rejeu aboutit.
  if (mode === "flood") {
    for (let i = 0; i < 100_000; i++) send({ type: "ready" });
    send({ type: "result", id: m.id, ok: true, result: RESULT });
  }
  // Erreur sans pile valable : acceptée, pile ignorée.
  if (mode === "stackless") send({ type: "result", id: m.id, ok: false, kind: "error", message: "défaut", stack: 5 });
});
process.on("disconnect", () => process.exit(0));
process.send({ type: "ready" });
