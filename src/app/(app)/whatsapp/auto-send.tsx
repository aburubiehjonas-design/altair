"use client";
import { useActionState, useMemo, useState } from "react";
import { FIRST_NAME, preview, type WaTemplate } from "@/lib/whatsapp/rules";
import type { FormState } from "@/components/ui/action-form";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { announceAction } from "./actions";

const idle: FormState = { status: "idle", message: null };

/** Envoi automatique d'un modèle validé par Meta aux clients d'accord. */
export function AutoSend({ establishmentId, templates, audience, left }: { establishmentId: string; templates: WaTemplate[]; audience: number; left: number }) {
  const [s, action, pending] = useActionState(announceAction, idle);
  const submit = useKeptSubmit(s, action);
  const [key, setKey] = useState(templates[0] ? `${templates[0].name}|${templates[0].language}` : "");
  const t = templates.find((x) => `${x.name}|${x.language}` === key) ?? null;
  const [values, setValues] = useState<Record<string, string>>({});
  const vals = useMemo(() => (t ? t.variables.map((v) => values[`${key}:${v}`] ?? "") : []), [t, values, key]);
  const n = Math.min(audience, left);
  if (!templates.length) return <p className="text-sm text-muted">Aucun modèle validé par Meta pour l&apos;instant. Créez-en un dans WhatsApp Manager › Modèles de message (catégorie Marketing), puis revenez.</p>;
  return (
    <form action={action} onSubmit={(e) => { if (!window.confirm(`Envoyer ce message à ${n} client(s) ? Meta facture chaque message à votre compte.`)) { e.preventDefault(); return; } submit(e); }} className="space-y-3" data-wa-auto>
      <input type="hidden" name="establishmentId" value={establishmentId} />
      <input type="hidden" name="template" value={t?.name ?? ""} /><input type="hidden" name="language" value={t?.language ?? ""} />
      <input type="hidden" name="values" value={JSON.stringify(vals)} />
      <div><label htmlFor="wa-tpl" className="mb-1 block text-[13px] font-medium text-fg">Modèle</label>
        <select id="wa-tpl" value={key} onChange={(e) => setKey(e.target.value)} className="h-11 w-full rounded-[10px] border border-border bg-surface px-3 text-base lg:h-9 lg:text-sm">
          {templates.map((x) => <option key={`${x.name}|${x.language}`} value={`${x.name}|${x.language}`}>{x.name} ({x.language})</option>)}
        </select></div>
      {t && t.variables.map((v) => {
        const k = `${key}:${v}`, first = values[k] === FIRST_NAME;
        return (
          <div key={k}><label htmlFor={`wa-v-${v}`} className="mb-1 block text-[13px] font-medium text-fg">Partie {`{{${v}}}`}</label>
            <div className="flex gap-2">
              <input id={`wa-v-${v}`} value={first ? "Prénom du client" : values[k] ?? ""} disabled={first} onChange={(e) => setValues({ ...values, [k]: e.target.value })} maxLength={500}
                className="h-11 min-w-0 flex-1 rounded-[10px] border border-border bg-surface px-3 text-base disabled:text-muted lg:h-9 lg:text-sm" />
              <button type="button" onClick={() => setValues({ ...values, [k]: first ? "" : FIRST_NAME })} className="h-11 shrink-0 rounded-[10px] border border-border px-3 text-xs font-semibold lg:h-9">{first ? "Texte" : "Prénom"}</button>
            </div></div>
        );
      })}
      {t && <p className="whitespace-pre-line rounded-[10px] bg-surface-2 p-3 text-sm" data-wa-preview>{preview(t, vals, "Marie")}</p>}
      {s.status !== "idle" && <p role={s.status === "error" ? "alert" : "status"} className={`text-sm ${s.status === "error" ? "text-danger" : "text-success"}`}>{s.message}</p>}
      <button type="submit" disabled={pending || !n || vals.some((v) => !v.trim())} className="inline-flex h-11 items-center justify-center rounded-[10px] bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50 lg:h-10">
        {pending ? "Envoi…" : `Envoyer à ${n} client(s)`}</button>
    </form>
  );
}
