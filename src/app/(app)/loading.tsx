export default function Loading() {
  return (
    <div aria-busy="true" aria-live="polite" className="space-y-6">
      <span className="sr-only">Chargement…</span>
      <div className="space-y-3"><div className="skeleton h-3 w-28" /><div className="skeleton h-8 w-72" /><div className="skeleton h-4 w-[min(32rem,80%)]" /></div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">{Array.from({ length: 8 }, (_, i) => <div key={i} className="skeleton h-40 !rounded-[var(--radius-card)]" />)}</div>
    </div>
  );
}
