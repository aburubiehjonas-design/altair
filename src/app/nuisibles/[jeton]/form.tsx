"use client";
import { useActionState } from "react";
import { SignaturePad } from "@/components/ui/signature-pad";
import { signVisitAction, type TechState } from "./actions";

type Pre = { technicianName: string | null; activity: string | null; pests: string[]; findings: string | null; actions: string | null; recommendations: string | null; products: string | null };
const field = "w-full rounded-lg border border-border bg-surface-2 px-3 py-2 text-base";

export function TechnicianForm({ token, pre, pests, activities }: { token: string; pre: Pre; pests: readonly { code: string; label: string }[]; activities: readonly { code: string; label: string }[] }) {
  const [s, action, pending] = useActionState(signVisitAction.bind(null, token), { status: "idle", message: null } as TechState);
  if (s.status === "success") return <p className="rounded-xl border border-success/40 bg-success/5 p-4 text-sm" role="status">{s.message}</p>;
  return (
    <form action={action} className="space-y-4">
      <div><label htmlFor="t-name" className="text-sm font-medium">Votre nom *</label><input id="t-name" name="technicianName" required maxLength={120} defaultValue={pre.technicianName ?? ""} className={field} /></div>
      <fieldset>
        <legend className="text-sm font-medium">Activité constatée *</legend>
        <div className="mt-1 flex flex-wrap gap-3 text-sm">{activities.map((a) => <label key={a.code} className="flex items-center gap-2"><input type="radio" name="activity" value={a.code} required defaultChecked={pre.activity === a.code} /> {a.label}</label>)}</div>
      </fieldset>
      <fieldset>
        <legend className="text-sm font-medium">Nuisibles concernés</legend>
        <div className="mt-1 grid grid-cols-1 gap-1 text-sm sm:grid-cols-2">{pests.map((p) => <label key={p.code} className="flex items-center gap-2"><input type="checkbox" name="pests" value={p.code} defaultChecked={pre.pests.includes(p.code)} /> {p.label}</label>)}</div>
      </fieldset>
      <div><label htmlFor="t-f" className="text-sm font-medium">Constat (postes contrôlés, consommations, traces)</label><textarea id="t-f" name="findings" rows={3} maxLength={2000} defaultValue={pre.findings ?? ""} className={field} /></div>
      <div><label htmlFor="t-a" className="text-sm font-medium">Mesures prises</label><textarea id="t-a" name="actions" rows={2} maxLength={2000} defaultValue={pre.actions ?? ""} className={field} /></div>
      <div><label htmlFor="t-r" className="text-sm font-medium">Recommandations au restaurant</label><textarea id="t-r" name="recommendations" rows={2} maxLength={2000} defaultValue={pre.recommendations ?? ""} className={field} /></div>
      <div><label htmlFor="t-p" className="text-sm font-medium">Produits utilisés (nom, n° d&apos;AMM)</label><input id="t-p" name="products" maxLength={1000} defaultValue={pre.products ?? ""} className={field} /></div>
      <SignaturePad name="signature" label="Votre signature" />
      {s.status === "error" && <p className="text-sm text-danger" role="alert">{s.message}</p>}
      <button type="submit" disabled={pending} className="h-12 w-full rounded-xl bg-accent text-base font-semibold text-white disabled:opacity-50">{pending ? "Enregistrement…" : "Valider et signer"}</button>
    </form>
  );
}
