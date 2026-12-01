"use client";
import { useActionState } from "react";
import { AccessPartsFields } from "@/components/team/access-parts-fields";
import { Alert } from "@/components/ui/primitives";
import { bulkGrantAccessAction, type BulkAccessState } from "./space-actions";

const IDLE: BulkAccessState = { status: "idle", message: null, rows: [] };

/** Ouvre l'accès de tous les salariés cochés dans la liste (cases liées par l'attribut form="acces-groupe"). */
export function BulkAccessForm({ eligible }: { eligible: number }) {
  const [s, action, pending] = useActionState(bulkGrantAccessAction, IDLE);
  return (
    <form id="acces-groupe" action={action} className="mb-5 rounded-xl border border-border bg-surface-2/60 p-4">
      <p className="mb-2 text-[15px] font-semibold text-fg">Ouvrir l&apos;accès de plusieurs salariés</p>
      <p className="mb-3 text-xs text-muted">Cochez les salariés dans la liste ci-dessous ({eligible} sans accès avec un e-mail), choisissez les accès puis validez. Chacun reçoit son invitation pour choisir son mot de passe.</p>
      <div className="flex flex-col items-start gap-4">
        <AccessPartsFields />
        <button type="submit" disabled={pending} className="inline-flex h-9 items-center rounded-[10px] bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-50">{pending ? "Ouverture…" : "Ouvrir l'accès des salariés cochés"}</button>
      </div>
      <div aria-live="polite" className="mt-3 space-y-2">
        {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
        {s.rows.length > 0 && (
          <ul className="space-y-1.5 text-xs">
            {s.rows.map((r, i) => (
              <li key={i} className={r.ok ? "" : "text-danger"}>
                <span className="font-medium">{r.name}</span> : {r.note}
                {r.link && <input readOnly value={r.link} aria-label={`Lien pour ${r.name}`} onFocus={(e) => e.currentTarget.select()} className="mt-1 block h-8 w-full rounded-[10px] border border-border px-2 font-mono text-[11px] text-fg" />}
              </li>
            ))}
          </ul>
        )}
      </div>
    </form>
  );
}
