"use client";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { useId, useState, useTransition } from "react";
import { ArrowDown, ArrowUp, Pencil, Plus } from "lucide-react";
import type { SalesStep } from "@/lib/administratif/sales-steps";
import { IDLE } from "@/components/ui/action-form";
import { Input, Label } from "@/components/ui/primitives";
import { useLoadedAt } from "@/components/ui/opened-since";
import { showToast } from "@/components/ui/toast";
import { linkButton } from "../link-button";
import { moveStepAction, removeStepAction, saveStepAction } from "./actions";
import { EditDialog } from "./edit-dialog";

const EMPTY: SalesStep = { id: "", title: "", timing: "", instruction: "", phrase: "" };
const icon =
  "grid h-11 w-11 place-items-center rounded-btn text-accent hover:bg-surface-2 disabled:opacity-30 disabled:hover:bg-transparent";

/** Les étapes dans l'ordre du service : modifier, déplacer, ajouter, retirer. */
export function StepsList({
  steps,
  establishmentId,
  manage,
}: {
  steps: SalesStep[];
  establishmentId: string;
  manage: boolean;
}) {
  const [draft, setDraft] = useState<SalesStep | null>(null);
  const [moving, start] = useTransition();
  const uid = useId();
  const loadedAt = useLoadedAt(steps);
  const move = (id: string, by: -1 | 1) =>
    start(async () => {
      const f = new FormData();
      f.set("establishmentId", establishmentId);
      f.set("id", id);
      f.set("by", String(by));
      const r = await sansCoupure(moveStepAction)(IDLE, f);
      if (r.status === "error" && r.message) showToast(r.message);
    });
  return (
    <section className="overflow-hidden rounded-[var(--radius-card)] border border-border bg-surface">
      <ol className="divide-y divide-border">
        {steps.map((s, i) => (
          <li key={s.id} className="flex items-start gap-3 py-3 pl-4 pr-2" data-step={s.title}>
            <span
              aria-hidden
              className="num mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[var(--mod-administratif)] text-sm font-bold text-white"
            >
              {i + 1}
            </span>
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="break-words font-semibold">{s.title}</span>
                {s.timing && <span className="text-sm text-muted">{s.timing}</span>}
              </p>
              <p className="mt-0.5 break-words text-sm">{s.instruction}</p>
              {s.phrase && <p className="mt-0.5 break-words text-sm italic text-accent">«&nbsp;{s.phrase}&nbsp;»</p>}
            </div>
            {manage && (
              <div className="flex shrink-0">
                <button
                  type="button"
                  className={icon + " max-sm:hidden"}
                  disabled={i === 0 || moving}
                  onClick={() => move(s.id, -1)}
                  aria-label={`Monter : ${s.title}`}
                >
                  <ArrowUp className="h-4 w-4" aria-hidden />
                </button>
                <button
                  type="button"
                  className={icon + " max-sm:hidden"}
                  disabled={i === steps.length - 1 || moving}
                  onClick={() => move(s.id, 1)}
                  aria-label={`Descendre : ${s.title}`}
                >
                  <ArrowDown className="h-4 w-4" aria-hidden />
                </button>
                <button type="button" className={icon} onClick={() => setDraft(s)} aria-label={`Modifier : ${s.title}`}>
                  <Pencil className="h-4 w-4" aria-hidden />
                </button>
              </div>
            )}
          </li>
        ))}
      </ol>
      {manage && (
        <div className="border-t border-border p-3">
          <button type="button" onClick={() => setDraft(EMPTY)} className={linkButton("secondary", "max-sm:w-full")}>
            <Plus className="h-4 w-4" aria-hidden />
            Ajouter une étape
          </button>
        </div>
      )}
      {draft && (
        <EditDialog
          title={draft.id ? "Modifier l'étape" : "Ajouter une étape"}
          hidden={{ establishmentId, id: draft.id }}
          save={saveStepAction}
          submit={draft.id ? "Enregistrer" : "Ajouter"}
          remove={
            draft.id && steps.length > 1
              ? { action: removeStepAction, label: "Retirer cette étape", confirm: `Retirer « ${draft.title} » ?` }
              : undefined
          }
          loadedAt={draft.id ? loadedAt : undefined}
          onClose={() => setDraft(null)}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor={`${uid}-t`} required>
                Étape
              </Label>
              <Input id={`${uid}-t`} name="title" defaultValue={draft.title} required maxLength={60} />
            </div>
            <div>
              <Label htmlFor={`${uid}-d`}>Quand, ou en combien de temps</Label>
              <Input id={`${uid}-d`} name="timing" defaultValue={draft.timing} maxLength={60} placeholder="2 minutes" />
            </div>
          </div>
          <div>
            <Label htmlFor={`${uid}-i`} required>
              Ce qu&apos;on fait
            </Label>
            <Input id={`${uid}-i`} name="instruction" defaultValue={draft.instruction} required maxLength={200} />
          </div>
          <div>
            <Label htmlFor={`${uid}-p`}>Ce qu&apos;on dit</Label>
            <Input id={`${uid}-p`} name="phrase" defaultValue={draft.phrase} maxLength={160} />
          </div>
          {draft.id && (
            <div className="grid grid-cols-2 gap-2 sm:hidden">
              {([-1, 1] as const).map((by) => {
                const i = steps.findIndex((s) => s.id === draft.id);
                return (
                  <button
                    key={by}
                    type="button"
                    disabled={moving || i + by < 0 || i + by >= steps.length}
                    onClick={() => move(draft.id, by)}
                    className={linkButton("secondary", "disabled:opacity-40")}
                  >
                    {by < 0 ? (
                      <ArrowUp className="h-4 w-4" aria-hidden />
                    ) : (
                      <ArrowDown className="h-4 w-4" aria-hidden />
                    )}
                    {by < 0 ? "Monter" : "Descendre"}
                  </button>
                );
              })}
            </div>
          )}
        </EditDialog>
      )}
    </section>
  );
}
