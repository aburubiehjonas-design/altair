"use client";
import { useActionState } from "react";
import { Mail } from "lucide-react";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { Alert } from "@/components/ui/primitives";
import { supplierLinkAction, type LinkState } from "../actions";

const IDLE: LinkState = { status: "idle", message: null };

/** Nouveau lien de réponse d'un fournisseur : e-mail prérempli à ouvrir, lien à copier, ou e-mail par la boîte d'envoi. */
export function SupplierLinkForm({ requestId, supplierId, canEmail }: { requestId: string; supplierId: string; canEmail: boolean }) {
  const [s, act, pending] = useActionState(supplierLinkAction, IDLE);
  const submit = useKeptSubmit(s, act);
  return (
    <form action={act} onSubmit={submit} className="space-y-2">
      <input type="hidden" name="id" value={requestId} /><input type="hidden" name="supplierId" value={supplierId} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" name="email" value="0" disabled={pending} className="inline-flex h-8 items-center rounded-[10px] border border-border bg-surface px-3 text-[13px] font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:opacity-50">{pending ? "Préparation…" : "Lien de réponse"}</button>
        {canEmail && <button type="submit" name="email" value="1" disabled={pending} className="inline-flex h-8 items-center gap-1.5 rounded-[10px] border border-border bg-surface px-3 text-[13px] font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:opacity-50"><Mail className="h-3.5 w-3.5" /> Envoyer par e-mail</button>}
      </div>
      <div aria-live="polite">
        {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
        {s.link && (
          <div className="mt-2 rounded-xl border border-accent/25 bg-accent-soft p-3 text-xs">
            <p className="mb-1 font-medium text-fg">{s.linkLabel}</p>
            <div className="flex gap-2">
              <input readOnly value={s.link} aria-label="Lien à copier" className="h-8 min-w-0 flex-1 rounded-[10px] border border-border px-3 font-mono text-[11px] text-fg" onFocus={(e) => e.currentTarget.select()} />
              <button type="button" className="h-8 rounded-[10px] border border-border bg-surface px-3 text-[13px] font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2" onClick={() => void navigator.clipboard?.writeText(s.link!)}>Copier</button>
            </div>
            {s.mailto && <a href={s.mailto} className="mt-2 inline-flex h-8 items-center gap-1.5 rounded-[10px] border border-border bg-surface px-3 text-[13px] font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"><Mail className="h-3.5 w-3.5" /> Ouvrir l&apos;e-mail prérempli</a>}
          </div>
        )}
      </div>
    </form>
  );
}
