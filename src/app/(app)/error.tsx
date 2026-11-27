"use client";
import { Button } from "@/components/ui/primitives";

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="mx-auto max-w-lg rounded-2xl border border-danger/40 bg-danger/5 p-6" role="alert">
      <h1 className="text-lg font-semibold text-danger">Une erreur est survenue</h1>
      <p className="mt-2 text-sm text-muted">L&apos;opération n&apos;a pas abouti et aucune donnée partielle n&apos;a été affichée. {error.digest && <>Référence : <code>{error.digest}</code>.</>}</p>
      <Button className="mt-4" variant="secondary" onClick={reset}>Réessayer</Button>
    </div>
  );
}
