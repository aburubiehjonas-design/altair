"use client";
import { useState, type FormEvent } from "react";
import { Alert, Input, Label, Select } from "@/components/ui/primitives";
import { canvaFormatsFor, type CanvaKind } from "@/lib/canva/rules";
import { createCanvaDesignAction } from "@/app/(app)/canva/actions";

/** Créer un design vierge dans Canva au format choisi, puis l'ouvrir dans l'éditeur Canva (v0.279). */
export function CanvaCreateForm({ establishmentId, kind }: { establishmentId: string; kind: CanvaKind }) {
  const formats = canvaFormatsFor(kind);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true); setError(null);
    try {
      const r = await createCanvaDesignAction({ establishmentId, kind, format: String(f.get("format") ?? ""), title: String(f.get("title") ?? "") });
      if (!r.ok) { setError(r.message); setBusy(false); return; }
      window.location.assign(r.url);
    } catch { setError("Canva n'a pas répondu : réessayez dans un instant."); setBusy(false); }
  }
  return (
    <form onSubmit={submit} className="grid grid-cols-1 items-end gap-3 sm:grid-cols-4" data-canva-create={kind}>
      <div className="sm:col-span-2"><Label htmlFor={`canva-format-${kind}`}>{kind === "carte" ? "Nouvelle carte dans Canva" : "Nouvelle affiche dans Canva"} : format</Label>
        <Select id={`canva-format-${kind}`} name="format" defaultValue={formats[0]!.code}>{formats.map((f) => <option key={f.code} value={f.code}>{f.label}</option>)}</Select></div>
      <div><Label htmlFor={`canva-title-${kind}`}>Nom (facultatif)</Label><Input id={`canva-title-${kind}`} name="title" maxLength={120} placeholder={kind === "carte" ? "Nouvelle carte" : "Nouvelle affiche"} /></div>
      <button type="submit" disabled={busy} className="inline-flex h-10 items-center justify-center rounded-[10px] border border-border bg-surface px-4 text-sm font-semibold hover:bg-surface-2 disabled:opacity-50">
        {busy ? "Création dans Canva…" : "Créer dans Canva"}
      </button>
      {error && <div className="sm:col-span-4"><Alert tone="danger" title={error} /></div>}
    </form>
  );
}
