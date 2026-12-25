"use client";
import { GESTE_COUPURE, estCoupureReseau } from "@/lib/web/coupure-reseau";
import { PublicLinkInvalid, PublicLinkOffline } from "@/components/brand/public-link";
import { useEffect, useState, useTransition } from "react";
import { useUrlToken } from "@/lib/react/use-url-token";
import { Alert, Button } from "@/components/ui/primitives";
import { stopTrackingAction, unsubscribeAction, unsubscribeInfoAction } from "./actions";

/** Désabonnement en un clic : le jeton reste dans l'ancre de l'URL (jamais envoyé dans l'adresse au serveur). */
/** Coupure de réseau : `null` (rien n'a changé, on peut refaire) au lieu de la page d'erreur. */
const horsCoupure = (p: Promise<boolean>) =>
  p.catch((e: unknown) => {
    if (estCoupureReseau(e)) return null;
    throw e;
  });

export function UnsubscribeView() {
  const token = useUrlToken();
  const [loaded, setInfo] = useState<{ establishment: string; done: boolean; measured: boolean } | null | undefined>(
    undefined,
  );
  const info = token === null ? null : loaded;
  const [done, setDone] = useState(false);
  const [untracked, setUntracked] = useState(false);
  const [failed, setFailed] = useState<false | "erreur" | "coupure">(false);
  const [illisible, setIllisible] = useState(false);
  const [essai, setEssai] = useState(0);
  const [pending, start] = useTransition();
  useEffect(() => {
    if (token)
      unsubscribeInfoAction(token).then(
        (r) => (r === "erreur" ? setIllisible(true) : setInfo(r)),
        () => setIllisible(true),
      );
  }, [token, essai]);
  if (illisible)
    return (
      <PublicLinkOffline
        onRetry={() => {
          setIllisible(false);
          setEssai((n) => n + 1);
        }}
      />
    );
  if (info === undefined)
    return (
      <p role="status" className="text-sm text-muted">
        Chargement…
      </p>
    );
  if (!info || !token)
    return (
      <PublicLinkInvalid>
        Ce lien de désabonnement n&apos;est pas valable. Répondez simplement à l&apos;e-mail reçu pour demander à ne
        plus en recevoir.
      </PublicLinkInvalid>
    );
  if (done || info.done)
    return (
      <Alert tone="success" title="C'est fait : vous ne recevrez plus nos e-mails d'information.">
        Votre choix est enregistré pour {info.establishment}. Vous pouvez toujours réserver comme d&apos;habitude.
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
      {info.measured && !untracked && (
        <p className="text-sm text-muted">
          Vous aviez accepté que nous mesurions l&apos;ouverture de nos e-mails et les clics. Vous pouvez arrêter
          seulement cette mesure.
        </p>
      )}
      {failed && (
        <Alert
          tone="danger"
          title={failed === "coupure" ? GESTE_COUPURE : "Erreur technique : réessayez dans un instant."}
        />
      )}
      <Button
        type="button"
        className="h-11 w-full"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const ok = await horsCoupure(unsubscribeAction(token));
            setDone(ok === true);
            setFailed(ok === null ? "coupure" : ok ? false : "erreur");
          })
        }
      >
        {pending ? "…" : "Me désabonner"}
      </Button>
      {info.measured && !untracked && (
        <Button
          type="button"
          variant="secondary"
          className="h-11 w-full"
          disabled={pending}
          data-stop-tracking
          onClick={() =>
            start(async () => {
              const ok = await horsCoupure(stopTrackingAction(token));
              setUntracked(ok === true);
              setFailed(ok === null ? "coupure" : ok ? false : "erreur");
            })
          }
        >
          {pending ? "…" : "Garder les e-mails, sans mesure"}
        </Button>
      )}
      {untracked && (
        <Alert tone="success" title="C'est fait : nous ne mesurons plus l'ouverture ni les clics de vos e-mails." />
      )}
    </section>
  );
}
