"use client";
import { useRef, useState } from "react";
import { recordTraceQuickAction } from "../actions";
import { Alert } from "@/components/ui/primitives";
import { LABEL_PHOTO, shrinkPhoto as shrink } from "@/lib/web/shrink-photo";

/**
 * Traçabilité en rafale : on photographie les étiquettes à la suite, chacune est enregistrée aussitôt (heure et auteur
 * automatiques), sans choisir le produit. Une étiquette « à identifier » peut être complétée plus tard depuis la liste.
 */
export function BurstForm({ establishmentId, usages }: { establishmentId: string; usages: readonly { code: string; label: string }[] }) {
  const [usage, setUsage] = useState("reception");
  const [saved, setSaved] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const onFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true); setError(null);
    for (const f of Array.from(files)) {
      const fd = new FormData();
      fd.set("establishmentId", establishmentId);
      fd.set("usage", usage);
      fd.set("photo", await shrink(f, LABEL_PHOTO), "etiquette.jpg");
      const r = await recordTraceQuickAction(fd);
      if (r.status === "success") setSaved((n) => n + 1);
      else { setError(r.message); break; }
    }
    setBusy(false);
    if (fileRef.current) fileRef.current.value = "";
  };
  return (
    <div className="space-y-4">
      <fieldset className="min-w-0"><legend className="mb-1.5 text-[13px] font-medium text-fg">Moment</legend>
        <div className="grid grid-cols-3 gap-2">{usages.map((u) => (
          <button key={u.code} type="button" aria-pressed={usage === u.code} onClick={() => setUsage(u.code)} className={`min-h-12 rounded-[10px] border px-2 py-1.5 text-sm font-medium leading-snug text-fg ${usage === u.code ? "border-accent bg-accent-soft" : "border-border bg-surface hover:border-border-strong hover:bg-surface-2"}`}>{u.label}</button>
        ))}</div>
      </fieldset>
      <input ref={fileRef} id="tr-burst" type="file" accept="image/*" capture="environment" multiple className="sr-only" onChange={(e) => onFiles(e.target.files)} disabled={busy} />
      <label htmlFor="tr-burst" className={`flex h-28 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-accent/50 bg-accent-soft text-accent touch-manipulation ${busy ? "opacity-60" : ""}`}>
        <svg viewBox="0 0 24 24" className="h-8 w-8" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></svg>
        <span className="text-base font-semibold">{busy ? "Enregistrement…" : saved ? "Photographier l'étiquette suivante" : "Photographier une étiquette"}</span>
      </label>
      <div aria-live="polite">
        {saved > 0 && <Alert tone="success" title={`${saved} étiquette(s) enregistrée(s) dans cette série.`}>Chaque photo est enregistrée aussitôt, avec l&apos;heure et votre nom. Le produit peut être précisé plus tard depuis la liste (« Compléter »).</Alert>}
        {error && <Alert tone="danger" title={error} />}
      </div>
    </div>
  );
}
