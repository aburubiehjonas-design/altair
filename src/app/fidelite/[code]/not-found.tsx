/** Numéro inconnu : réponse 404 (audit sécurité N-10), avec le même message qu'avant. */
export default function NotFound() {
  return (
    <main className="relative grid min-h-dvh place-items-center px-4 py-8">
      <p
        role="alert"
        className="w-full max-w-sm rounded-[var(--radius-card)] border border-border bg-surface p-6 text-sm text-muted shadow-xs"
      >
        Cette carte de fidélité n&apos;est pas disponible. Demandez au restaurant.
      </p>
    </main>
  );
}
