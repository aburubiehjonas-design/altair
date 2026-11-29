"use client";
import { useActionState, useEffect, useRef, useState } from "react";
import { recordInterventionAction, reportIssueAction, saveDetailsAction, setIssueStatusAction } from "./actions";
import { Alert, Button, Input, Label, Select } from "@/components/ui/primitives";
import type { FormState } from "@/components/ui/action-form";
import { shrinkPhoto } from "@/lib/web/shrink-photo";
import { useKeptSubmit } from "@/components/ui/kept-submit";

const idle: FormState = { status: "idle", message: null };
const big = "h-12 text-base";
type Opt = { code: string; label: string };
const Msg = ({ s }: { s: FormState }) => <div aria-live="polite">{s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}</div>;

/** Signaler une panne au téléphone : équipement, gravité, ce qui ne va pas, photo. */
export function IssueForm({ equipment, severities, selected }: { equipment: { id: string; name: string; location: string | null }[]; severities: readonly Opt[]; selected?: string }) {
  const [s, dispatch, pending] = useActionState(reportIssueAction, idle);
  const [eq, setEq] = useState(selected ?? "");
  const [sev, setSev] = useState("genant");
  const [photo, setPhoto] = useState<Blob | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const onFile = async (f?: File) => { if (!f) return; const b = await shrinkPhoto(f); setPhoto(b); setPreview((p) => { if (p) URL.revokeObjectURL(p); return URL.createObjectURL(b); }); };
  const submit = (fd: FormData) => { fd.delete("photoInput"); if (photo) fd.set("photo", photo, "panne.jpg"); dispatch(fd); };
  return (
    <form action={submit} className="space-y-4">
      <input type="hidden" name="equipmentId" value={eq} />
      <input type="hidden" name="severity" value={sev} />
      <fieldset className="min-w-0"><legend className="mb-1.5 text-xs font-medium text-muted">Équipement</legend>
        <div className="grid grid-cols-2 gap-2">{equipment.map((e) => (
          <button key={e.id} type="button" aria-pressed={eq === e.id} onClick={() => setEq(e.id)} className={`min-h-12 rounded-lg border px-2 text-left text-sm ${eq === e.id ? "border-accent bg-accent-soft" : "border-border"}`}>
            <span className="block font-medium">{e.name}</span>{e.location && <span className="block text-[11px] text-muted">{e.location}</span>}
          </button>
        ))}</div>
      </fieldset>
      <fieldset className="min-w-0"><legend className="mb-1.5 text-xs font-medium text-muted">Gravité</legend>
        <div className="grid grid-cols-3 gap-2">{severities.map((x) => (
          <button key={x.code} type="button" aria-pressed={sev === x.code} onClick={() => setSev(x.code)}
            className={`min-h-12 rounded-lg border px-2 text-xs font-medium ${sev === x.code ? (x.code === "bloquant" ? "border-danger bg-danger/10 text-danger" : "border-accent bg-accent-soft") : "border-border"}`}>{x.label}</button>
        ))}</div>
      </fieldset>
      <div><Label htmlFor="is-t" required>Ce qui ne va pas</Label><Input id="is-t" name="title" required minLength={3} maxLength={160} className={big} placeholder="Ex. ne chauffe plus, fuite d'eau, bruit anormal" /></div>
      <div><Label htmlFor="is-d">Détails</Label><textarea id="is-d" name="description" maxLength={2000} rows={3} className="w-full rounded-lg border border-border bg-surface-2 px-3 py-2 text-base" /></div>
      <div>
        <input id="is-photo" name="photoInput" type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => onFile(e.target.files?.[0])} />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {preview ? <div className="flex items-center gap-3"><img src={preview} alt="Photo de la panne" className="h-20 w-20 rounded-lg border border-border object-cover" /><label htmlFor="is-photo" className="cursor-pointer text-sm text-accent">Reprendre la photo</label></div>
          : <label htmlFor="is-photo" className="flex h-14 cursor-pointer items-center justify-center rounded-xl border-2 border-dashed border-border text-sm font-medium text-muted touch-manipulation">Ajouter une photo (facultatif)</label>}
      </div>
      <Msg s={s} />
      <button type="submit" disabled={pending || !eq} className="h-14 w-full rounded-xl bg-accent text-base font-semibold text-white hover:bg-accent-strong disabled:opacity-50">{pending ? "Envoi…" : eq ? "Signaler la panne" : "Choisissez l'équipement"}</button>
    </form>
  );
}

export function IssueStatusForm({ id, status }: { id: string; status: string }) {
  const [s, action, pending] = useActionState(setIssueStatusAction, idle);
  const actionSubmit = useKeptSubmit(s, action);
  return (
    <div className="space-y-3">
      {status === "ouvert" && <form action={action} onSubmit={actionSubmit}><input type="hidden" name="id" value={id} /><input type="hidden" name="status" value="en_cours" /><Button type="submit" disabled={pending}>Prendre en charge</Button></form>}
      {status !== "resolu" ? (
        <form action={action} onSubmit={actionSubmit} className="space-y-2">
          <input type="hidden" name="id" value={id} /><input type="hidden" name="status" value="resolu" />
          <Label htmlFor="iss-r" required>Réparée : ce qui a été fait</Label>
          <Input id="iss-r" name="resolution" required maxLength={2000} placeholder="Ex. joint changé par nos soins" />
          <Button type="submit" disabled={pending}>Marquer réparée</Button>
        </form>
      ) : (
        <form action={action} onSubmit={actionSubmit}><input type="hidden" name="id" value={id} /><input type="hidden" name="status" value="ouvert" /><button type="submit" disabled={pending} className="text-xs text-muted hover:text-danger">Réouvrir la panne</button></form>
      )}
      <Msg s={s} />
    </div>
  );
}

export function InterventionForm({ equipment, kinds, issueId, today, defaultKind = "preventive" }: { equipment: { id: string; name: string }[]; kinds: readonly Opt[]; issueId?: string; today: string; defaultKind?: string }) {
  const [s, action, pending] = useActionState(recordInterventionAction, idle);
  const actionSubmit = useKeptSubmit(s, action);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => { if (s.status === "success") ref.current?.reset(); }, [s]);
  return (
    <form ref={ref} action={action} onSubmit={actionSubmit} className="space-y-3">
      {issueId && <input type="hidden" name="issueId" value={issueId} />}
      {equipment.length === 1 ? <input type="hidden" name="equipmentId" value={equipment[0]!.id} /> : (
        <div><Label htmlFor="in-eq" required>Équipement</Label><Select id="in-eq" name="equipmentId" required>{equipment.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select></div>
      )}
      <div className="grid grid-cols-2 gap-3">
        <div><Label htmlFor="in-d" required>Date</Label><Input id="in-d" name="performedOn" type="date" required max={today} defaultValue={today} /></div>
        <div><Label htmlFor="in-k" required>Type</Label><Select id="in-k" name="kind" defaultValue={defaultKind}>{kinds.map((k) => <option key={k.code} value={k.code}>{k.label}</option>)}</Select></div>
      </div>
      <div><Label htmlFor="in-desc" required>Ce qui a été fait</Label><Input id="in-desc" name="description" required minLength={3} maxLength={2000} placeholder="Ex. nettoyage du condenseur, remplacement du thermostat" /></div>
      <div className="grid grid-cols-2 gap-3">
        <div><Label htmlFor="in-p">Prestataire</Label><Input id="in-p" name="provider" maxLength={120} /></div>
        <div><Label htmlFor="in-c">Coût HT (€)</Label><Input id="in-c" name="costHt" inputMode="decimal" maxLength={20} placeholder="Ex. 180,50" /></div>
        <div><Label htmlFor="in-f">N° de facture</Label><Input id="in-f" name="invoiceRef" maxLength={80} /></div>
        <div><Label htmlFor="in-n">Prochain entretien</Label><Input id="in-n" name="nextDueOn" type="date" /></div>
      </div>
      <p className="text-[11px] text-muted">Sans date de prochain entretien, ALTAIR la calcule avec la périodicité de la fiche (sauf pour une réparation).</p>
      {issueId && <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="resolveIssue" defaultChecked />La panne est réparée</label>}
      <Button type="submit" disabled={pending}>{pending ? "Enregistrement…" : "Enregistrer l'intervention"}</Button>
      <Msg s={s} />
    </form>
  );
}

export type DetailsInitial = { id: string; brand: string; model: string; serialNumber: string; installedOn: string; warrantyUntil: string; servicePartner: string; servicePhone: string; serviceEveryMonths: string; purchasePriceHt: string };
export function DetailsForm({ initial }: { initial: DetailsInitial }) {
  const [s, action, pending] = useActionState(saveDetailsAction, idle);
  const actionSubmit = useKeptSubmit(s, action);
  const f = (name: keyof DetailsInitial, label: string, extra: Record<string, unknown> = {}) => (
    <div><Label htmlFor={`dt-${name}`}>{label}</Label><Input id={`dt-${name}`} name={name} defaultValue={initial[name]} maxLength={120} {...extra} /></div>
  );
  return (
    <form action={action} onSubmit={actionSubmit} className="space-y-3">
      <input type="hidden" name="id" value={initial.id} />
      <div className="grid grid-cols-2 gap-3">
        {f("brand", "Marque")}{f("model", "Modèle")}{f("serialNumber", "N° de série")}{f("installedOn", "Mise en service", { type: "date" })}
        {f("warrantyUntil", "Garantie jusqu'au", { type: "date" })}{f("serviceEveryMonths", "Entretien tous les (mois)", { type: "number", min: 1, max: 60 })}
        {f("servicePartner", "Société d'entretien")}{f("servicePhone", "Téléphone", { type: "tel" })}
        {f("purchasePriceHt", "Prix d'achat HT (€)", { inputMode: "decimal", placeholder: "ex. 2 400" })}
      </div>
      <Button type="submit" disabled={pending}>{pending ? "Enregistrement…" : "Enregistrer la fiche"}</Button>
      <Msg s={s} />
    </form>
  );
}
