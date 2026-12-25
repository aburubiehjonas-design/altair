"use client";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { reseauJoignable } from "@/lib/web/reseau-joignable";

/** Temps pendant lequel un deuxième appui est ignoré : un dossier de plusieurs mois met quelques secondes à se préparer. */
export const PREPARATION_MS = 8_000;

/**
 * Téléchargement en POST (le jeton n'apparaît jamais dans une adresse) : réseau coupé, la page reste et le dit.
 * Appli HACCP, tour 32 : rien ne bougeait pendant la préparation du fichier, le contrôleur appuyait plusieurs fois et
 * chaque appui refaisait tout le dossier. Le navigateur ne dit pas quand le fichier arrive : le message le précise.
 */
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
  const [sent, setSent] = useState(false);
  useEffect(() => {
    if (!sent) return;
    const t = setTimeout(() => setSent(false), PREPARATION_MS);
    return () => clearTimeout(t);
  }, [sent]);
  async function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    if (busy || sent) return;
    setBusy(true);
    setFailed(false);
    if (await reseauJoignable()) {
      form.submit();
      setSent(true);
    } else setFailed(true);
    setBusy(false);
  }
  return (
    <form method="post" action={action} onSubmit={send} className={className}>
      {Object.entries(fields).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <button type="submit" aria-busy={busy || sent} className={buttonClass}>
        {children}
      </button>
      <div aria-live="polite">
        {sent && (
          <p className="mt-2 text-center text-sm text-muted" data-download-sent>
            Le fichier se prépare. Il arrive dans quelques secondes, un peu plus s&apos;il est gros.
          </p>
        )}
        {failed && (
          <p className="mt-2 text-center text-sm font-medium text-danger" data-download-offline>
            Pas de connexion : rien n&apos;a été téléchargé. Vérifiez le réseau, puis réessayez.
          </p>
        )}
      </div>
    </form>
  );
}
