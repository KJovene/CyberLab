export function ScopeBand({ scope }: { scope: readonly string[] }) {
  return (
    <p
      role="note"
      className="flex min-w-0 items-stretch overflow-hidden rounded-control border border-sodium/60 bg-sodium/10 text-base text-papier"
    >
      <span
        aria-hidden="true"
        className="w-3 shrink-0"
        style={{
          backgroundImage:
            "repeating-linear-gradient(45deg, var(--color-sodium) 0 4px, transparent 4px 8px)",
        }}
      />
      <span className="min-w-0 break-words px-3 py-1.5 font-bold">{`Périmètre autorisé\u00A0: ${scope.join(", ")}`}</span>
    </p>
  );
}
