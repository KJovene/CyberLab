import type { FixReport, FixResult } from "@/engine/game/fix";

type Kind = "attack" | "functional" | "hardening";

/** Ce que veut dire chaque résultat, selon le genre de test (« passed » = comportement attendu observé). */
function outcome(kind: Kind, r: FixResult): string {
  if (kind === "attack") return r.passed ? "bloquée" : `l'attaque passe encore (${r.category})`;
  if (kind === "functional") {
    return r.passed ? "fonctionne" : "ne fonctionne plus : ta correction a cassé ce service pour ses utilisateurs légitimes";
  }
  return r.passed ? "présent" : "absent";
}

function Group({ title, kind, results }: { title: string; kind: Kind; results: FixResult[] }) {
  if (results.length === 0) return null;
  return (
    <section className="mt-3">
      <h3 className="text-base font-bold text-papier">{title}</h3>
      <ul className="mt-1 space-y-2">
        {results.map((r) => (
          <li key={r.id} data-passed={r.passed} className="flex gap-2 text-base">
            <span aria-hidden="true" className={`w-5 shrink-0 text-center font-bold ${r.passed ? "text-signal" : "text-alerte"}`}>
              {r.passed ? "✓" : "✗"}
            </span>
            <span className="min-w-0 break-words">
              <span className="sr-only">{r.passed ? "Réussi : " : "En échec : "}</span>
              <span className="text-papier">{r.label}</span>
              <span className={r.passed ? "text-brume" : "text-alerte"}> — {outcome(kind, r)}</span>
              {r.detail ? <span className="block text-sm text-brume">{r.detail}</span> : null}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function refusalReasons(report: FixReport): string {
  const reasons: string[] = [];
  const open = report.attacks.filter((a) => !a.passed).length;
  if (open > 0) reasons.push(`${open} attaque${open > 1 ? "s passent" : " passe"} encore`);
  if (report.functional.some((f) => !f.passed)) reasons.push("le service ne fonctionne plus normalement pour ses utilisateurs légitimes");
  return reasons.join(" et ");
}

/**
 * Rapport d'une vérification, test par test (✓ / ✗). Le résumé est annoncé : `status` si la correction
 * est validée, `alert` sinon (ou si la vérification a été refusée).
 */
export function FixReportView({ report }: { report: FixReport }) {
  if (report.refused) {
    return (
      <p role="alert" className="text-base text-alerte">
        {report.refused}
      </p>
    );
  }
  return (
    <div>
      {report.validated ? (
        <p role="status" className="text-base font-bold text-signal">
          Correction validée : toutes les attaques échouent et le service fonctionne toujours.
        </p>
      ) : (
        <p role="alert" className="text-base font-bold text-alerte">
          Correction refusée : {refusalReasons(report)}.
        </p>
      )}
      <Group title="Attaques rejouées" kind="attack" results={report.attacks} />
      <Group title="Fonctionnement pour les utilisateurs légitimes" kind="functional" results={report.functional} />
      <Group title="Renforcements (bonus facultatif)" kind="hardening" results={report.hardening} />
      {!report.validated && report.hardening.length > 0 ? (
        <p className="mt-2 text-sm text-brume">Les renforcements ne comptent qu&apos;une fois la correction validée.</p>
      ) : null}
    </div>
  );
}
