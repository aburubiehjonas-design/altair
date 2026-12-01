"use client";
import { useActionState, useEffect, useState } from "react";
import { Check } from "lucide-react";
import { recordCleaningAction } from "../actions";
import { Alert } from "@/components/ui/primitives";
import type { FormState } from "@/components/ui/action-form";
import { useKeptSubmit } from "@/components/ui/kept-submit";

const idle: FormState = { status: "idle", message: null };
export type CleaningZoneView = { id: string; name: string; tasks: { id: string; name: string; method: string | null; frequency: string; due: boolean; late?: boolean; dueBy?: string | null; last: string | null }[] };

/** Postes à nettoyer, cochés au doigt, validés en une fois. */
export function CleaningForm({ establishmentId, zones }: { establishmentId: string; zones: CleaningZoneView[] }) {
  const [s, action, pending] = useActionState(recordCleaningAction, idle);
  const actionSubmit = useKeptSubmit(s, action);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [showAll, setShowAll] = useState(false);
  useEffect(() => { if (s.status === "success") setChecked(new Set()); }, [s]);
  const toggle = (id: string) => setChecked((c) => { const n = new Set(c); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const due = zones.reduce((n, z) => n + z.tasks.filter((t) => t.due).length, 0);
  return (
    <form action={action} onSubmit={actionSubmit} className="space-y-4">
      <input type="hidden" name="establishmentId" value={establishmentId} />
      {[...checked].map((id) => <input key={id} type="hidden" name="taskId" value={id} />)}
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-muted">{due ? `${due} poste(s) à faire` : "Tout est à jour."}</p>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-5 w-5 shrink-0 appearance-none rounded-md border-2 border-border-strong bg-field checked:border-accent checked:bg-accent checked:shadow-[inset_0_0_0_3px_var(--field)]" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />Afficher tous les postes</label>
      </div>
      {zones.map((z) => {
        const tasks = z.tasks.filter((t) => showAll || t.due || checked.has(t.id));
        if (!tasks.length) return null;
        return (
          <section key={z.id} className="space-y-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">{z.name}</h2>
            <ul className="space-y-2">
              {tasks.map((t) => {
                const on = checked.has(t.id);
                return (
                  <li key={t.id}>
                    <button type="button" onClick={() => toggle(t.id)} aria-pressed={on}
                      className={`flex w-full items-center gap-3 rounded-2xl border p-4 text-left touch-manipulation ${on ? "border-success bg-success/10" : "border-border bg-surface"}`}>
                      <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg border-2 ${on ? "border-success bg-success text-white" : "border-border-strong"}`}>{on && <Check className="h-5 w-5" aria-hidden />}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium text-fg">{t.name}{t.late && <span className="ml-2 rounded-full bg-danger/12 px-2 py-0.5 text-[11px] font-semibold text-danger">En retard</span>}</span>
                        <span className="block text-[11px] text-muted">{t.frequency}{t.dueBy ? ` · avant ${t.dueBy.replace(":", " h ")}` : ""}{t.method ? ` · ${t.method}` : ""}</span>
                        <span className={`block text-[11px] ${t.due ? "text-warning" : "text-muted"}`}>{t.last ? `Dernier : ${t.last}` : "Jamais fait : donnée manquante"}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
      <input name="comment" maxLength={500} placeholder="Commentaire (facultatif)" aria-label="Commentaire" className="h-12 w-full rounded-xl border border-border px-3 text-sm text-fg" />
      <div className="sticky bottom-[calc(var(--tabbar-h)+0.5rem)] z-10 space-y-2 lg:bottom-4">
        <div aria-live="polite">{s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}</div>
        <button type="submit" disabled={pending || !checked.size} className="h-14 w-full rounded-xl bg-accent text-base font-semibold text-white shadow-accent hover:bg-accent-strong disabled:border disabled:border-border-strong disabled:bg-surface-3 disabled:text-muted disabled:shadow-card">
          {pending ? "Enregistrement…" : checked.size ? `Valider ${checked.size} poste(s) nettoyé(s)` : "Cochez les postes nettoyés"}
        </button>
      </div>
    </form>
  );
}
