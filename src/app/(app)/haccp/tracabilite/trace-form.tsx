"use client";
import { useActionState, useEffect, useRef, useState } from "react";
import { completeTraceAction, recordTraceAction } from "../actions";
import { Alert, Input, Label } from "@/components/ui/primitives";
import type { FormState } from "@/components/ui/action-form";
import { shrinkPhoto as shrink } from "@/lib/web/shrink-photo";

const idle: FormState = { status: "idle", message: null };
export function TraceForm({ establishmentId, usages, allergens, items, suppliers, complete }: {
  establishmentId: string; usages: readonly { code: string; label: string }[]; allergens: readonly { code: string; label: string }[]; items: string[]; suppliers: string[];
  /** Compléter une étiquette prise en rafale : la photo d'origine est reprise. */
  complete?: { id: string; usage: string; hasPhoto: boolean };
}) {
  const [s, dispatch, pending] = useActionState(complete ? completeTraceAction : recordTraceAction, idle);
  const [usage, setUsage] = useState(complete?.usage ?? "reception");
  const [photo, setPhoto] = useState<Blob | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const ref = useRef<HTMLFormElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (s.status !== "success") return;
    ref.current?.reset(); setPhoto(null); setPicked([]); setUsage("reception");
    setPreview((p) => { if (p) URL.revokeObjectURL(p); return null; });
  }, [s]);
  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true);
    const b = await shrink(f);
    setPhoto(b);
    setPreview((p) => { if (p) URL.revokeObjectURL(p); return URL.createObjectURL(b); });
    setBusy(false);
  };
  const submit = (fd: FormData) => {
    fd.delete("photoInput");
    if (photo) fd.set("photo", photo, "etiquette.jpg");
    dispatch(fd);
  };
  const big = "h-12 text-base";
  return (
    <form ref={ref} action={submit} className="space-y-4">
      <input type="hidden" name="establishmentId" value={establishmentId} />
      <input type="hidden" name="usage" value={usage} />
      {complete && <input type="hidden" name="completeId" value={complete.id} />}
      {complete ? (
        complete.hasPhoto ? (
          // eslint-disable-next-line @next/next/no-img-element
          <a href={`/haccp/tracabilite/photo/${complete.id}`} target="_blank" rel="noopener"><img src={`/haccp/tracabilite/photo/${complete.id}`} alt="Photo de l'étiquette à compléter" className="max-h-64 w-full rounded-xl border border-border object-contain" /></a>
        ) : <p className="text-sm text-muted">Étiquette sans photo.</p>
      ) : <div>
        <input ref={fileRef} id="tr-photo" name="photoInput" type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => onFile(e.target.files?.[0])} />
        {preview ? (
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={preview} alt="Photo de l'étiquette" className="h-28 w-28 rounded-xl border border-border object-cover" />
            <div className="space-y-2 text-sm">
              <p className="text-success">Photo prête ({Math.round((photo?.size ?? 0) / 1024)} Ko)</p>
              <button type="button" onClick={() => fileRef.current?.click()} className="h-10 rounded-[10px] border border-border px-3 hover:border-border-strong hover:bg-surface-2 bg-surface shadow-xs font-semibold text-fg">Reprendre</button>
              <button type="button" onClick={() => { setPhoto(null); setPreview((p) => { if (p) URL.revokeObjectURL(p); return null; }); if (fileRef.current) fileRef.current.value = ""; }} className="ml-2 h-10 rounded-[10px] px-3 text-muted hover:text-danger">Retirer</button>
            </div>
          </div>
        ) : (
          <label htmlFor="tr-photo" className="flex h-24 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-accent/50 bg-accent-soft text-accent touch-manipulation">
            <svg viewBox="0 0 24 24" className="h-7 w-7" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></svg>
            <span className="text-base font-semibold">{busy ? "Préparation de la photo…" : "Photographier l'étiquette"}</span>
          </label>
        )}
      </div>}
      <fieldset className="min-w-0"><legend className="mb-1.5 text-[13px] font-medium text-fg">Moment</legend>
        <div className="grid grid-cols-3 gap-2">{usages.map((u) => (
          <button key={u.code} type="button" aria-pressed={usage === u.code} onClick={() => setUsage(u.code)} className={`min-h-12 rounded-[10px] border px-2 py-1.5 text-sm font-medium leading-snug text-fg ${usage === u.code ? "border-accent bg-accent-soft" : "border-border bg-surface hover:border-border-strong hover:bg-surface-2"}`}>{u.label}</button>
        ))}</div>
      </fieldset>
      <div><Label htmlFor="tr-p" required>Produit</Label><Input id="tr-p" name="productLabel" required maxLength={160} list="tr-items" className={big} placeholder="Ex. crème fraîche 35 %" /></div>
      <datalist id="tr-items">{items.map((i) => <option key={i} value={i} />)}</datalist>
      <div className="grid grid-cols-2 gap-3">
        <div><Label htmlFor="tr-l">N° de lot</Label><Input id="tr-l" name="lotNumber" maxLength={60} className={big} autoCapitalize="characters" /></div>
        <div><Label htmlFor="tr-d">{usage === "reception" ? "DLC / DDM" : "DLC après ouverture"}</Label><Input id="tr-d" name="dlc" type="date" className={big} /></div>
      </div>
      {usage !== "reception" && <p className="text-[11px] text-muted">Avec cette date, ALTAIR rappelle le produit la veille et le jour de sa DLC sur la page HACCP.</p>}
      {usage === "production" && <div><Label htmlFor="tr-pr">Préparation concernée</Label><Input id="tr-pr" name="productionName" maxLength={120} className={big} placeholder="Ex. blanquette du jour" /></div>}
      <details className="rounded-xl border border-border-strong bg-surface p-4 shadow-xs">
        <summary className="flex cursor-pointer items-center justify-between gap-3 text-sm font-medium text-fg after:mr-1 after:-mt-1 after:h-2 after:w-2 after:shrink-0 after:rotate-45 after:border-b-2 after:border-r-2 after:border-muted after:content-[''] [[open]>&]:after:mt-1 [[open]>&]:after:rotate-[225deg]">Fournisseur, marque, poids</summary>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div><Label htmlFor="tr-s">Fournisseur</Label><Input id="tr-s" name="supplierName" maxLength={120} list="tr-sup" className={big} /></div>
          <div><Label htmlFor="tr-b">Marque</Label><Input id="tr-b" name="brand" maxLength={80} className={big} /></div>
          <div><Label htmlFor="tr-w">Poids / quantité</Label><Input id="tr-w" name="weight" maxLength={40} className={big} placeholder="Ex. 5 kg" /></div>
        </div>
        <datalist id="tr-sup">{suppliers.map((x) => <option key={x} value={x} />)}</datalist>
      </details>
      <fieldset className="min-w-0"><legend className="mb-1.5 text-[13px] font-medium text-fg">Allergènes indiqués sur l'étiquette</legend>
        <div className="flex flex-wrap gap-2">{allergens.map((a) => {
          const on = picked.includes(a.code);
          return (
            <label key={a.code} className={`inline-flex min-h-10 cursor-pointer items-center rounded-full border px-3 text-xs font-medium ${on ? "border-warning bg-warning/10 text-warning" : "border-border"}`}>
              <input type="checkbox" name="allergen" value={a.code} checked={on} onChange={() => setPicked((p) => (on ? p.filter((x) => x !== a.code) : [...p, a.code]))} className="sr-only" />{a.label}
            </label>
          );
        })}</div>
      </fieldset>
      <div><Label htmlFor="tr-c">Commentaire</Label><Input id="tr-c" name="comment" maxLength={500} className={big} /></div>
      <div aria-live="polite">{s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}</div>
      <button type="submit" disabled={pending || busy} className="h-14 w-full rounded-xl bg-accent text-base font-semibold text-white hover:bg-accent-strong disabled:opacity-50 shadow-accent">{pending ? "Enregistrement…" : complete ? "Enregistrer l'étiquette complétée" : "Enregistrer"}</button>
    </form>
  );
}
