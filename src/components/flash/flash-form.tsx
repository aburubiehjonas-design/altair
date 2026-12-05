"use client";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Camera, Check, Copy, ImagePlus, MessageCircle, RotateCcw, Trash2 } from "lucide-react";
import { addPhotoAction, removePhotoAction, reopenAction, saveDraftAction, sharedAction, validateAction } from "@/app/(app)/flash/actions";
import { IDLE, type FormState } from "@/components/ui/action-form";
import { Alert, Badge, Card } from "@/components/ui/primitives";
import { ORIGIN_LABEL, type FieldOrigin, type FlashField } from "@/lib/flash/rules";
import type { FlashDetail } from "@/lib/services/flash";

const ORIGIN_TONE: Record<FieldOrigin, "success" | "info" | "accent" | "warning" | "neutral"> = {
  sync: "success", calc: "info", manual: "accent", pending: "warning", unavailable: "neutral",
};
const big = "h-12 w-full rounded-xl border border-border bg-surface px-3 text-base text-fg shadow-xs focus:border-accent focus:outline-none disabled:opacity-60";

/** Réduit une photo de téléphone (souvent plus de 5 Mo) à 1 600 px de côté, en JPEG, avant l'envoi. */
async function shrink(file: File): Promise<Blob> {
  if (file.size < 1_500_000 || !file.type.startsWith("image/")) return file;
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * k); canvas.height = Math.round(bmp.height * k);
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((res) => canvas.toBlob((b) => res(b ?? file), "image/jpeg", 0.82));
  } catch { return file; }
}

export function FlashForm({ detail: d }: { detail: FlashDetail }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [state, setState] = useState<FormState>(IDLE);
  const [saved, setSaved] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const formRef = useRef<HTMLFormElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const storeKey = `altair:flash:${d.establishment.id}:${d.day}:${d.kind}`;
  const editable = d.canRecord && !d.frozen;
  const base = { establishmentId: d.establishment.id, day: d.day, kind: d.kind };

  const fd = (extra: Record<string, string | Blob> = {}) => {
    const f = new FormData();
    for (const [k, v] of Object.entries({ ...base, ...extra })) f.append(k, v);
    return f;
  };

  // Brouillon local : retrouvé si l'envoi n'a pas abouti (coupure réseau), effacé après un enregistrement réussi.
  useEffect(() => {
    if (!editable) return;
    const raw = localStorage.getItem(storeKey);
    if (!raw || !formRef.current) return;
    try {
      const vals = JSON.parse(raw) as Record<string, string>;
      for (const [k, v] of Object.entries(vals)) {
        const el = formRef.current.elements.namedItem(k) as HTMLInputElement | HTMLTextAreaElement | null;
        if (el && el.value !== v) el.value = v;
      }
      schedule(0);
    } catch { localStorage.removeItem(storeKey); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function collect() {
    const vals: Record<string, string> = {};
    if (!formRef.current) return vals;
    for (const el of Array.from(formRef.current.elements) as HTMLInputElement[]) if (el.name?.startsWith("m.")) vals[el.name] = el.value;
    return vals;
  }

  function schedule(ms = 900) {
    if (timer.current) clearTimeout(timer.current);
    const vals = collect();
    localStorage.setItem(storeKey, JSON.stringify(vals));
    setSaved("saving");
    timer.current = setTimeout(() => {
      start(async () => {
        const r = await saveDraftAction(IDLE, fd(vals));
        if (r.status === "success") { localStorage.removeItem(storeKey); setSaved("saved"); setState(IDLE); router.refresh(); }
        else { setSaved("error"); setState(r); }
      });
    }, ms);
  }

  function act(fn: (s: FormState, f: FormData) => Promise<FormState>, f: FormData, after?: () => void) {
    start(async () => { const r = await fn(IDLE, f); setState(r); if (r.status === "success") { after?.(); router.refresh(); } });
  }

  async function upload(slot: string, file: File | undefined) {
    if (!file) return;
    const blob = await shrink(file);
    act(addPhotoAction, fd({ slot, photo: new File([blob], "photo.jpg", { type: blob.type || "image/jpeg" }) }));
  }

  const pct = d.progress.total ? Math.round((d.progress.done / d.progress.total) * 100) : 100;
  const complete = d.progress.done === d.progress.total;
  const waLink = useMemo(() => `https://wa.me/?text=${encodeURIComponent(d.message)}`, [d.message]);
  const [copied, setCopied] = useState(false);

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <div className="flex items-center justify-between gap-2 text-sm">
          <span className="font-semibold text-fg">{d.progress.done}/{d.progress.total} éléments obligatoires</span>
          {editable && <span className="text-xs text-muted" aria-live="polite">{saved === "saving" ? "Enregistrement…" : saved === "saved" ? "Brouillon enregistré" : saved === "error" ? "Non enregistré : gardé sur ce téléphone" : ""}</span>}
          {d.frozen && <Badge tone="success"><Check className="h-3 w-3" aria-hidden />{d.sharedAt ? "Envoyé" : "Validé"}</Badge>}
        </div>
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuenow={d.progress.done} aria-valuemin={0} aria-valuemax={d.progress.total} aria-label="Avancement">
          <div className={`h-full rounded-full ${complete ? "bg-success" : "bg-accent"}`} style={{ width: `${pct}%` }} />
        </div>
        <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-[13px]">
          <dt className="text-muted">Manager</dt><dd className="text-fg">{d.managerName ?? "Donnée manquante"}</dd>
          <dt className="text-muted">Au planning</dt><dd className="text-fg">{d.onDuty.length ? d.onDuty.join(", ") : "Aucun responsable planifié"}</dd>
          {d.frozen && <><dt className="text-muted">Validé par</dt><dd className="text-fg">{d.validatedBy ?? "Ancien compte"}{d.version > 1 ? ` (version ${d.version})` : ""}</dd></>}
        </dl>
      </Card>

      <form ref={formRef} onSubmit={(e) => e.preventDefault()} className="space-y-4">
        <Card className="space-y-3 p-4">
          <h2 className="text-[15px] font-semibold text-fg">Données du Flash</h2>
          {d.fields.map((f) => <FieldRow key={f.key} f={f} editable={editable} onChange={() => schedule()} />)}
        </Card>
      </form>

      {d.photos.length > 0 && (
        <Card className="space-y-3 p-4">
          <h2 className="text-[15px] font-semibold text-fg">Photos</h2>
          {d.photos.map((p) => (
            <div key={p.slot} className="rounded-xl border border-border p-3" data-flash-photo={p.slot}>
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium text-fg">{p.label}{p.required ? <span className="text-danger"> *</span> : <span className="text-muted"> (facultative)</span>}</span>
                <Badge tone={p.present ? "success" : p.required ? "warning" : "neutral"}>{p.present ? "Ajoutée" : "À prendre"}</Badge>
              </div>
              {p.photoId && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={`/flash/photo/${p.photoId}`} alt={p.label} className="mt-2 max-h-56 w-full rounded-lg object-cover" />
              )}
              {editable && (
                <div className="mt-2 flex flex-wrap gap-2">
                  <label className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-xl bg-accent px-4 text-sm font-semibold text-white">
                    <Camera className="h-4 w-4" aria-hidden />{p.present ? "Reprendre" : "Prendre la photo"}
                    <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => void upload(p.slot, e.target.files?.[0])} disabled={pending} />
                  </label>
                  <label className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-xl border border-border px-4 text-sm font-semibold text-fg">
                    <ImagePlus className="h-4 w-4" aria-hidden />Galerie
                    <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(e) => void upload(p.slot, e.target.files?.[0])} disabled={pending} />
                  </label>
                  {p.photoId && <button type="button" className="inline-flex h-11 items-center gap-2 rounded-xl px-3 text-sm text-muted hover:text-danger" disabled={pending}
                    onClick={() => act(removePhotoAction, fd({ photoId: p.photoId! }))}><Trash2 className="h-4 w-4" aria-hidden />Retirer</button>}
                </div>
              )}
            </div>
          ))}
        </Card>
      )}

      <Card className="p-4">
        <h2 className="mb-2 text-[15px] font-semibold text-fg">{d.frozen ? "Message à partager" : "Aperçu du message"}</h2>
        <pre className="whitespace-pre-wrap rounded-xl bg-surface-2 p-3 font-sans text-[14px] leading-snug text-fg" data-flash-message>{d.message}</pre>
        {d.frozen && d.canRecord && (
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className="inline-flex h-11 items-center gap-2 rounded-xl border border-border px-4 text-sm font-semibold"
              onClick={() => { void navigator.clipboard?.writeText(d.message).then(() => setCopied(true)); }}><Copy className="h-4 w-4" aria-hidden />{copied ? "Copié" : "Copier"}</button>
            <a href={waLink} target="_blank" rel="noopener noreferrer" className="inline-flex h-11 items-center gap-2 rounded-xl bg-success px-4 text-sm font-semibold text-white"
              onClick={() => { if (!d.sharedAt && d.id) act(sharedAction, fd({ id: d.id, channel: "whatsapp" })); }}><MessageCircle className="h-4 w-4" aria-hidden />Ouvrir WhatsApp</a>
            {!d.sharedAt && copied && d.id && <button type="button" className="inline-flex h-11 items-center gap-2 rounded-xl border border-border px-4 text-sm font-semibold" disabled={pending}
              onClick={() => act(sharedAction, fd({ id: d.id!, channel: "copie" }))}><Check className="h-4 w-4" aria-hidden />J&apos;ai envoyé le message</button>}
          </div>
        )}
        {d.frozen && <p className="mt-2 text-xs text-muted">ALTAIR n&apos;envoie rien tout seul : WhatsApp s&apos;ouvre avec le message, vous choisissez le groupe et joignez les photos.</p>}
      </Card>

      {state.message && <Alert tone={state.status === "success" ? "success" : "danger"} title={state.message} />}

      {d.frozen && d.canRecord && d.id && (
        <details className="rounded-xl border border-border bg-surface p-4">
          <summary className="cursor-pointer text-sm font-semibold text-fg"><RotateCcw className="mr-1 inline h-4 w-4" aria-hidden />Rouvrir pour corriger</summary>
          <form className="mt-3 space-y-2" onSubmit={(e) => { e.preventDefault(); const reason = new FormData(e.currentTarget).get("reason"); act(reopenAction, fd({ id: d.id!, reason: String(reason ?? "") })); }}>
            <label htmlFor="flash-reason" className="block text-[13px] text-muted">Motif (gardé au journal avec l&apos;ancienne version)</label>
            <input id="flash-reason" name="reason" required minLength={5} className={big} />
            <button type="submit" className="inline-flex h-11 items-center rounded-xl border border-border px-4 text-sm font-semibold" disabled={pending}>Rouvrir</button>
          </form>
        </details>
      )}

      {editable && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface/95 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur lg:left-[var(--sidebar-w,0px)]">
          <div className="mx-auto flex max-w-xl items-center gap-3">
            <p className="min-w-0 flex-1 truncate text-[13px] text-muted">{complete ? "Tout est prêt." : `Il manque : ${d.progress.missing.join(", ")}`}</p>
            <button type="button" disabled={!complete || pending || saved === "saving"} data-flash-validate
              className="inline-flex h-12 shrink-0 items-center gap-2 rounded-xl bg-accent px-5 text-base font-semibold text-white shadow-accent disabled:opacity-50"
              onClick={() => act(validateAction, fd())}><Check className="h-5 w-5" aria-hidden />Valider</button>
          </div>
        </div>
      )}
    </div>
  );
}

function FieldRow({ f, editable, onChange }: { f: FlashField; editable: boolean; onChange: () => void }) {
  const ref = useRef<HTMLInputElement | HTMLTextAreaElement>(null);
  const canType = editable && !!f.input && (f.display === null || f.origin === "manual" || f.input === "text");
  const tip = f.figure ? [f.figure.formula, f.figure.sources.join(" ; "), ...f.figure.warnings].filter(Boolean).join(" · ") : f.hint;
  return (
    <div className="border-b border-border/70 pb-3 last:border-b-0 last:pb-0" data-flash-field={f.key}>
      <div className="flex items-start justify-between gap-2">
        <span className="text-sm text-fg"><span aria-hidden>{f.emoji} </span>{f.label}{f.required && <span className="text-danger"> *</span>}</span>
        <Badge tone={ORIGIN_TONE[f.origin]} title={tip}>{ORIGIN_LABEL[f.origin]}</Badge>
      </div>
      {!canType && <p className={`mt-1 text-lg font-semibold ${f.display === null ? "text-warning" : "text-fg"}`} title={tip}>{f.display ?? "Donnée manquante"}</p>}
      {canType && (f.input === "text"
        ? <textarea ref={ref as React.RefObject<HTMLTextAreaElement>} name={`m.${f.key}`} defaultValue={f.manual ?? ""} rows={f.key === "comment" ? 3 : 1} maxLength={1000} onChange={onChange}
            aria-label={f.label} className="mt-1 w-full rounded-xl border border-border bg-surface p-3 text-base text-fg shadow-xs focus:border-accent focus:outline-none" />
        : <input ref={ref as React.RefObject<HTMLInputElement>} name={`m.${f.key}`} defaultValue={f.manual ?? ""} inputMode={f.input === "count" ? "numeric" : "decimal"} onChange={onChange}
            readOnly={f.restricted} aria-label={f.label} placeholder={f.input === "eur" ? "Montant en €" : f.input === "percent" ? "%" : "Nombre"} className={`mt-1 ${big}`} />)}
      {f.proposal && editable && f.manual !== f.proposal && (
        <button type="button" className="mt-2 inline-flex h-10 items-center rounded-xl border border-accent px-3 text-sm font-semibold text-accent"
          onClick={() => { if (ref.current) { ref.current.value = f.proposal!.replace(".", ","); onChange(); } }}>Valider la proposition ({f.proposal.replace(".", ",")} %)</button>
      )}
      {f.display === null && f.hint && <p className="mt-1 text-[13px] text-muted">{f.hint}</p>}
      {f.display !== null && f.origin === "manual" && f.hint && <p className="mt-1 text-[13px] text-muted">{f.hint}</p>}
    </div>
  );
}
