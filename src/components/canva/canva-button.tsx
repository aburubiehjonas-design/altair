"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Palette } from "lucide-react";
import { Alert } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";

type Result = { ok: true; url: string; message?: string } | { ok: false; message: string };

/**
 * Bouton Canva (v0.279) : lance l'action (ouverture, création, récupération), affiche l'attente, puis ouvre l'éditeur Canva
 * (adresse externe) ou la page d'ALTAIR renvoyée. Le message d'erreur reste sous le bouton. `run` : action serveur liée (bind).
 */
export function CanvaButton({ run, label, pending, className, internal = false }: {
  run: () => Promise<Result>; label: string; pending: string; className?: string; internal?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function go() {
    setBusy(true); setError(null);
    try {
      const r = await run();
      if (!r.ok) { setError(r.message); setBusy(false); return; }
      if (internal) { router.push(r.url); router.refresh(); return; }
      window.location.assign(r.url);
    } catch {
      setError("Canva n'a pas répondu : réessayez dans un instant."); setBusy(false);
    }
  }
  return (
    <span className="inline-flex flex-col gap-2">
      <button type="button" onClick={go} disabled={busy} data-canva-button={label}
        className={cn("inline-flex h-11 items-center gap-2 rounded-[10px] border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:opacity-50 lg:h-9", className)}>
        <Palette aria-hidden className="size-4" />{busy ? pending : label}
      </button>
      {error && <Alert tone="danger" title={error} />}
    </span>
  );
}
