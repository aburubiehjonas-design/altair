"use client";
import { useActionGardee } from "@/components/ui/action-gardee";
import { copyText } from "@/components/ui/copy-text";
import { Img } from "@/components/ui/img";
import { useActionState, useState } from "react";
import { ShareButton } from "@/components/ui/share-button";
import { Alert } from "@/components/ui/primitives";
import { createHaccpShareAction, revokeHaccpShareAction, type ShareFormState } from "./actions";
import { confirmSubmit } from "@/components/ui/confirm-dialog";
import { sansCoupure } from "@/lib/web/coupure-reseau";

const idle: ShareFormState = { status: "idle", message: null };
const input = "h-12 w-full rounded-btn border border-border bg-field px-3 text-base text-fg";

/** Création d'un accès contrôleur : période, durée (gros boutons), destinataire ; le QR code s'affiche une seule fois. */
export function HaccpShareForm({
  establishmentId,
  defaultFrom,
  today,
  durations,
}: {
  establishmentId: string;
  defaultFrom: string;
  today: string;
  durations: { hours: number; label: string }[];
}) {
  const [s, action, pending] = useActionState(sansCoupure(createHaccpShareAction, { uneFois: true }), idle);
  const [hours, setHours] = useState(4);
  return (
    <form action={action} className="space-y-4" data-testid="haccp-share-form">
      <input type="hidden" name="establishmentId" value={establishmentId} />
      <input type="hidden" name="hours" value={hours} />
      <fieldset>
        <legend className="mb-1.5 block text-meta font-medium text-fg">Période des relevés à montrer</legend>
        <div className="grid grid-cols-2 gap-3">
          <label className="text-xs text-muted">
            Du
            <input
              name="from"
              type="date"
              required
              defaultValue={defaultFrom}
              max={today}
              className={`${input} mt-1`}
            />
          </label>
          <label className="text-xs text-muted">
            Au
            <input name="to" type="date" required defaultValue={today} max={today} className={`${input} mt-1`} />
          </label>
        </div>
      </fieldset>
      <fieldset>
        <legend className="mb-1.5 block text-meta font-medium text-fg">Accès valable</legend>
        <div className="grid grid-cols-4 gap-2" role="radiogroup" aria-label="Durée de l'accès">
          {durations.map((d) => (
            <button
              key={d.hours}
              type="button"
              role="radio"
              aria-checked={hours === d.hours}
              onClick={() => setHours(d.hours)}
              className={`h-11 rounded-btn border text-sm font-medium touch-manipulation ${hours === d.hours ? "border-accent bg-accent text-white" : "border-border bg-surface"}`}
            >
              {d.label}
            </button>
          ))}
        </div>
      </fieldset>
      <label className="block text-meta font-medium text-fg">
        Pour (facultatif)
        <input
          name="label"
          maxLength={120}
          placeholder="Ex. DDPP, nom du contrôleur"
          className={`${input} mt-1.5 font-normal`}
        />
      </label>
      <button
        type="submit"
        disabled={pending}
        className="h-14 w-full rounded-xl bg-accent text-base font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50"
      >
        {pending ? "Création…" : "Créer le lien et le QR code"}
      </button>
      <div aria-live="polite">
        {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
        {s.link && (
          <div
            className="mt-3 flex flex-col items-center gap-3 rounded-2xl border border-accent/40 bg-accent-soft p-4 sm:flex-row sm:items-start"
            data-testid="haccp-share-link"
          >
            {s.qr && (
              <Img src={s.qr} alt="QR code de l'accès contrôleur" className="h-40 w-40 rounded-lg bg-white p-1" />
            )}
            <div className="w-full min-w-0 text-xs sm:flex-1">
              <p className="mb-1 font-medium text-fg">Lien en lecture seule, valable jusqu&apos;au {s.until} :</p>
              <div className="flex gap-2">
                <input
                  readOnly
                  value={s.link}
                  aria-label="Lien à copier"
                  className="h-9 min-w-0 flex-1 rounded-md border border-border bg-surface px-2 font-mono text-xs"
                  onFocus={(e) => e.currentTarget.select()}
                />
                <button
                  type="button"
                  className="h-9 rounded-md border border-border bg-surface px-3 hover:border-accent"
                  onClick={() => void copyText(s.link!, "Lien copié.")}
                >
                  Copier
                </button>
                <ShareButton url={s.link} />
              </div>
              <p className="mt-2 text-muted">
                Le contrôleur scanne le QR code avec son téléphone, ou vous lui envoyez le lien. Aucun compte n&apos;est
                nécessaire.
              </p>
            </div>
          </div>
        )}
      </div>
    </form>
  );
}

/** Couper un accès encore actif. */
export function RevokeShare({ establishmentId, id }: { establishmentId: string; id: string }) {
  const [s, action, pending] = useActionGardee(revokeHaccpShareAction);
  return (
    <form
      action={action}
      onSubmit={(e) => confirmSubmit(e, "Couper cet accès ? Le contrôleur ne pourra plus l'ouvrir.")}
    >
      <input type="hidden" name="establishmentId" value={establishmentId} />
      <input type="hidden" name="id" value={id} />
      <button
        type="submit"
        disabled={pending}
        className="inline-flex h-9 items-center rounded-lg border border-border bg-surface px-3 text-xs font-semibold hover:border-danger hover:text-danger"
      >
        {pending ? "…" : "Couper"}
      </button>
      {s.status === "error" && (
        <span role="alert" className="ml-2 text-xs text-danger">
          {s.message}
        </span>
      )}
    </form>
  );
}
