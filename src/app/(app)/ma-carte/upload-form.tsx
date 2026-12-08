"use client";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Alert, Input, Label, Select } from "@/components/ui/primitives";
import { MAX_CARD_BYTES, SEASONS, frMegabytes } from "@/lib/carte/rules";
import { finishMenuCardUploadAction, putMenuCardChunkAction, startMenuCardUploadAction } from "./actions";

/**
 * Dépôt de la carte (v0.278) : le PDF part en morceaux de 3 Mo, pour qu'une carte lourde (jusqu'à 25 Mo)
 * passe les limites d'envoi du site. Le message d'erreur reste sur la page, avec la raison.
 */
export function CardUploadForm({ establishmentId }: { establishmentId: string }) {
  const router = useRouter();
  const [step, setStep] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (step) return;
    const form = new FormData(e.currentTarget);
    const file = form.get("pdf");
    setError(null);
    if (!(file instanceof File) || !file.size) { setError("Choisissez le PDF de votre carte."); return; }
    if (file.size > MAX_CARD_BYTES) { setError(`Le PDF fait ${frMegabytes(file.size)} : ${frMegabytes(MAX_CARD_BYTES)} au plus. Enregistrez-le en « taille réduite » ou « qualité impression standard ».`); return; }
    try {
      setStep("Envoi de la carte…");
      const start = await startMenuCardUploadAction({ size: file.size, fileName: file.name });
      if (!start.ok) { setError(start.message); return; }
      for (let i = 0; i < start.chunks; i++) {
        if (start.chunks > 1) setStep(`Envoi de la carte… ${Math.round((i / start.chunks) * 100)} %`);
        const part = new FormData();
        part.set("uploadId", start.uploadId);
        part.set("index", String(i));
        part.set("chunk", file.slice(i * start.chunkBytes, Math.min(file.size, (i + 1) * start.chunkBytes)), "part");
        const r = await putMenuCardChunkAction(part);
        if (!r.ok) { setError(r.message); return; }
      }
      setStep("Lecture de la carte…");
      const done = await finishMenuCardUploadAction({ uploadId: start.uploadId, establishmentId, title: String(form.get("title") ?? ""), season: String(form.get("season") ?? "") });
      if (!done.ok) { setError(done.message); return; }
      setStep("Ouverture de l'éditeur…");
      router.push(`/ma-carte/${done.id}`);
      return;
    } catch {
      setError("L'envoi a été interrompu : vérifiez votre connexion et redéposez la carte.");
    } finally {
      setStep((s) => (s === "Ouverture de l'éditeur…" ? s : null));
    }
  }

  return (
    <form onSubmit={submit} className="grid grid-cols-1 items-end gap-3 sm:grid-cols-4" data-card-upload-form>
      <div className="sm:col-span-2"><Label htmlFor="carte-pdf">Fichier PDF</Label>
        <input id="carte-pdf" name="pdf" type="file" accept="application/pdf,.pdf" required
          className="block w-full rounded-[10px] border border-border bg-surface px-3 py-2 text-sm file:mr-3 file:rounded-md file:border-0 file:bg-surface-2 file:px-3 file:py-1 file:text-sm file:font-semibold" /></div>
      <div><Label htmlFor="carte-title">Nom (facultatif)</Label><Input id="carte-title" name="title" maxLength={120} placeholder="Ma carte" /></div>
      <div><Label htmlFor="carte-season">Saison</Label>
        <Select id="carte-season" name="season" defaultValue=""><option value="">Toute l&apos;année</option>{Object.entries(SEASONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></div>
      <div className="sm:col-span-4">
        <button type="submit" disabled={!!step} className="inline-flex h-10 items-center justify-center rounded-[10px] bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50">{step ?? "Déposer et modifier"}</button>
        <div aria-live="polite" className="mt-3">{error && <Alert tone="danger" title={error} />}</div>
      </div>
    </form>
  );
}
