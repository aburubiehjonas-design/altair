"use client";
import { useEffect, useState, useTransition } from "react";
import { useUrlToken } from "@/lib/react/use-url-token";
import { Alert, Button } from "@/components/ui/primitives";
import { unsubscribeAction, unsubscribeInfoAction } from "./actions";

/** Désabonnement en un clic : le jeton reste dans l'ancre de l'URL (jamais envoyé dans l'adresse au serveur). */
export function UnsubscribeView() {
  const token = useUrlToken();
  const [loaded, setInfo] = useState<{ establishment: string; done: boolean } | null | undefined>(undefined);
  const info = token === null ? null : loaded;
  const [done, setDone] = useState(false);
  const [failed, setFailed] = useState(false);
  const [pending, start] = useTransition();
  useEffect(() => {
    if (token) void unsubscribeInfoAction(token).then(setInfo);
  }, [token]);
  if (info === undefined)
    return (
      <p role="status" className="text-sm text-muted">
        Chargement…
      </p>
    );
  if (!info || !token)
    return (
      <p
        role="alert"
        className="rounded-[var(--radius-card)] border border-border bg-surface p-6 text-sm text-muted shadow-xs"
      >
        Ce lien de désabonnement n&apos;est pas valable. Répondez simplement à l&apos;e-mail reçu pour demander à ne
        plus en recevoir.
      </p>
    );
  if (done || info.done)
    return (
      <Alert tone="success" title="C'est fait : vous ne recevrez plus nos e-mails d'information.">
        {info.establishment} a été prévenu. Vous pouvez toujours réserver comme d&apos;habitude.
      </Alert>
    );
  return (
    <section className="space-y-4 rounded-[var(--radius-card)] border border-border bg-surface p-6 text-center shadow-xs">
      <p className="text-xs uppercase tracking-[0.25em] text-muted">{info.establishment}</p>
      <h1 className="text-xl font-bold text-fg">Ne plus recevoir nos e-mails</h1>
      <p className="text-sm text-muted">
        Vous ne recevrez plus nos nouvelles par e-mail. Les e-mails liés à vos réservations (confirmation) ne sont pas
        concernés.
      </p>
      {failed && <Alert tone="danger" title="Erreur technique : réessayez dans un instant." />}
      <Button
        type="button"
        className="h-11 w-full"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const ok = await unsubscribeAction(token);
            setDone(ok);
            setFailed(!ok);
          })
        }
      >
        {pending ? "…" : "Me désabonner"}
      </Button>
    </section>
  );
}
