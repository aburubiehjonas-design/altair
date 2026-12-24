"use client";
import { useState, type FormEvent, type ReactNode } from "react";
import { reseauJoignable } from "@/lib/web/reseau-joignable";

/** Téléchargement en POST (le jeton n'apparaît jamais dans une adresse) : réseau coupé, la page reste et le dit. */
export function DownloadForm({
  action,
  fields,
  className,
  buttonClass,
  children,
}: {
  action: string;
  fields: Record<string, string>;
  className?: string;
  buttonClass: string;
  children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    if (busy) return;
    setBusy(true);
    setFailed(false);
    if (await reseauJoignable()) form.submit();
    else setFailed(true);
    setBusy(false);
  }
  return (
    <form method="post" action={action} onSubmit={send} className={className}>
      {Object.entries(fields).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <button type="submit" aria-busy={busy} className={buttonClass}>
        {children}
      </button>
      <div aria-live="polite">
        {failed && (
          <p className="mt-2 text-center text-sm font-medium text-danger" data-download-offline>
            Pas de connexion : rien n&apos;a été téléchargé. Vérifiez le réseau, puis réessayez.
          </p>
        )}
      </div>
    </form>
  );
}
