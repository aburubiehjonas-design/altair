"use client";
import { UtensilsCrossed, X } from "lucide-react";
import { ActionForm } from "@/components/ui/action-form";
import { DialogKeyboard } from "@/components/ui/dialog-keyboard";
import { Img } from "@/components/ui/img";
import type { EmargementRow } from "@/lib/services/team/emargement";
import { CLOCK_KIND_LABEL, CLOCK_SOURCE_LABEL } from "@/lib/team/clock";
import { approveEventAction, reopenEmargementAction } from "../actions";
import { hm } from "./emargement-commun";

/** Pointages d'un shift : photos, signatures, acceptation d'un pointage, réouverture d'un shift validé. */
export function DetailShift({
  open,
  canValidate,
  dayHref,
  onClose,
}: {
  open: EmargementRow;
  canValidate: boolean;
  dayHref: string;
  onClose: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-coal/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="em-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <DialogKeyboard />
      <div className="max-h-[90dvh] w-full max-w-2xl overflow-y-auto rounded-3xl bg-surface p-5 shadow-card">
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <h2 id="em-title" className="text-lg font-semibold">
              {open.employee.name}
            </h2>
            <p className="text-sm text-muted">
              {open.planned
                ? `Planifié ${hm(open.planned.start)} - ${hm(open.planned.end)}, pause ${open.planned.breakMinutes} min`
                : "Pas de shift prévu"}
              {open.mealTaken ? " · repas pris sur place (déclaré à la borne)" : ""}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="grid h-10 w-10 place-items-center rounded-full hover:bg-surface-2"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
        {!open.punches.length ? (
          <p className="rounded-xl bg-surface-2 p-4 text-sm text-muted">Aucun pointage ce jour-là.</p>
        ) : (
          <ul className="space-y-3">
            {open.punches.map((p) => (
              <li
                key={p.id}
                className={`flex flex-wrap items-center gap-3 rounded-2xl border border-border p-3 ${p.status === "annule" ? "border-dashed bg-surface-2/40" : ""}`}
              >
                <div className="min-w-[150px]">
                  <p className={`font-semibold ${p.status === "annule" ? "line-through" : ""}`}>
                    {CLOCK_KIND_LABEL[p.kind]} à {hm(p.time)}
                  </p>
                  <p className="text-xs text-muted">
                    {CLOCK_SOURCE_LABEL[p.source] ?? p.source}
                    {p.status === "a_valider" ? " · à valider" : p.status === "annule" ? " · annulé" : ""}
                    {p.reason ? ` · ${p.reason}` : ""}
                  </p>
                </div>
                {p.status === "a_valider" && (
                  <ActionForm
                    action={approveEventAction}
                    hidden={{ id: p.id }}
                    submit="Accepter"
                    className="order-last ml-auto space-y-0"
                    buttonClass="h-10 rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
                  />
                )}
                {p.photo && (
                  <a href={`/pointeuse/photo/${p.id}`} target="_blank" rel="noopener">
                    <Img
                      src={`/pointeuse/photo/${p.id}`}
                      alt={`Photo ${CLOCK_KIND_LABEL[p.kind].toLowerCase()}`}
                      className="h-24 w-24 rounded-xl object-cover"
                    />
                  </a>
                )}
                {p.signature && (
                  <Img
                    src={`/pointeuse/signature/${p.id}`}
                    alt={`Signature ${CLOCK_KIND_LABEL[p.kind].toLowerCase()}`}
                    className="h-16 max-w-[200px] rounded-xl border border-border bg-white object-contain p-1"
                  />
                )}
              </li>
            ))}
          </ul>
        )}
        {open.mealTaken && (
          <p className="mt-3 flex items-center gap-2 text-sm text-muted">
            <UtensilsCrossed className="h-4 w-4" aria-hidden />
            Repas déclaré pris sur place au départ.
          </p>
        )}
        {canValidate && open.shiftId && (open.status === "valide" || open.status === "absent_valide") && (
          <ActionForm
            action={reopenEmargementAction}
            hidden={{ shiftId: open.shiftId }}
            submit="Rouvrir ce shift"
            className="mt-4 space-y-2"
            buttonClass="h-10 rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
          >
            <label className="block text-sm font-medium text-fg" htmlFor="reopen-reason">
              Motif (obligatoire, gardé au journal)
            </label>
            <input
              id="reopen-reason"
              name="reason"
              required
              minLength={5}
              maxLength={500}
              className="h-10 w-full rounded-btn border border-border bg-surface px-3 text-sm text-fg"
            />
          </ActionForm>
        )}
        <p className="mt-4 text-xs text-muted">
          Corriger ou annuler un pointage :{" "}
          <a href={dayHref} className="text-accent hover:underline">
            les pointages de cette journée
          </a>{" "}
          (motif obligatoire, reste visible).
        </p>
      </div>
    </div>
  );
}
