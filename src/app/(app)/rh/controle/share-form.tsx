"use client";
import { copyText } from "@/components/ui/copy-text";
import { Img } from "@/components/ui/img";
import { useActionState, useState } from "react";
import { Alert } from "@/components/ui/primitives";
import { createRhShareAction, revokeRhShareAction, type RhShareState } from "./actions";
import { confirmSubmit } from "@/components/ui/confirm-dialog";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { useKeptSubmit } from "@/components/ui/kept-submit";

const idle: RhShareState = { status: "idle", message: null };

/** Un bouton : lien en lecture seule + QR code pour le contrôleur (durée en pastilles, destinataire facultatif). */
export function RhShareForm({
  establishmentId,
  inspector,
  from,
  to,
  durations,
}: {
  establishmentId: string;
  inspector: string;
  from: string;
  to: string;
  durations: { hours: number; label: string }[];
}) {
  const [s, action, pending] = useActionState(sansCoupure(createRhShareAction, { uneFois: true }), idle);
  const submit = useKeptSubmit(s, action);
  const [hours, setHours] = useState(24);
  return (
    <form action={action} onSubmit={submit} className="space-y-3" data-testid="rh-share-form">
      <input type="hidden" name="establishmentId" value={establishmentId} />
      <input type="hidden" name="inspector" value={inspector} />
      <input type="hidden" name="from" value={from} />
      <input type="hidden" name="to" value={to} />
      <input type="hidden" name="hours" value={hours} />
      <div className="grid grid-cols-4 gap-2" role="radiogroup" aria-label="Lien valable">
        {durations.map((d) => (
          <button
            key={d.hours}
            type="button"
            role="radio"
            aria-checked={hours === d.hours}
            onClick={() => setHours(d.hours)}
            className={`h-10 rounded-btn border text-sm ${hours === d.hours ? "border-accent/40 bg-accent-soft font-semibold text-accent" : "border-border bg-surface font-medium"}`}
          >
            {d.label}
          </button>
        ))}
      </div>
      <input
        name="label"
        maxLength={120}
        placeholder="Pour (facultatif)"
        aria-label="Pour (facultatif)"
        className="h-10 w-full rounded-btn border border-border bg-field px-3 text-sm"
      />
      <button
        type="submit"
        disabled={pending}
        className="h-12 w-full rounded-xl border border-accent bg-surface text-sm font-semibold text-accent hover:bg-accent-soft disabled:opacity-50"
      >
        {pending ? "Création…" : "Créer le lien et le QR code"}
      </button>
      <div aria-live="polite">
        {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
        {s.link && (
          <div
            className="mt-3 flex flex-col items-center gap-3 rounded-2xl border border-accent/40 bg-accent-soft p-4 sm:flex-row sm:items-start"
            data-testid="rh-share-link"
          >
            {s.qr && <Img src={s.qr} alt="QR code du lien contrôleur" className="h-40 w-40 rounded-lg bg-white p-1" />}
            <div className="min-w-0 flex-1 text-xs">
              <p className="mb-1 font-medium text-fg">Valable jusqu&apos;au {s.until}</p>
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
              </div>
            </div>
          </div>
        )}
      </div>
    </form>
  );
}

export function RevokeRhShare({ establishmentId, id }: { establishmentId: string; id: string }) {
  const [s, action, pending] = useActionState(sansCoupure(revokeRhShareAction), idle);
  return (
    <form action={action} onSubmit={(e) => confirmSubmit(e, "Couper ce lien ?")}>
      <input type="hidden" name="establishmentId" value={establishmentId} />
      <input type="hidden" name="id" value={id} />
      <button
        type="submit"
        disabled={pending}
        className="inline-flex h-8 items-center rounded-lg border border-border bg-surface px-3 text-xs font-semibold hover:border-danger hover:text-danger"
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
