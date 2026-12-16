"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ImagePlus } from "lucide-react";
import { POSTER_TEMPLATES } from "@/lib/affichage/rules";
import { Alert, Label, Select } from "@/components/ui/primitives";
import { addBackgroundAction } from "../actions";
import { AudienceFields, type EstablishmentOption } from "./audience";
import { pluriel } from "@/lib/format/pluriel";

/** Réduit une image trop lourde (au-delà de 4,8 Mo) à 5 000 px en JPEG : reste nette pour une affiche A3 à 300 points par pouce. */
async function fit(file: File): Promise<File> {
  if (file.size <= 4.8 * 1024 * 1024) return file;
  const bmp = await createImageBitmap(file);
  for (const [max, q] of [[5000, 0.9], [4200, 0.86], [3500, 0.82]] as const) {
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
    const b = await new Promise<Blob | null>((res) => c.toBlob(res, "image/jpeg", q));
    if (b && b.size <= 4.8 * 1024 * 1024) { bmp.close(); return new File([b], file.name.replace(/\.[a-z0-9]+$/i, ".jpg"), { type: "image/jpeg" }); }
  }
  bmp.close();
  return file;
}

/** Dépôt de plusieurs fonds d'un coup, pour un événement et des destinataires. */
export function BackgroundUploader({ establishments }: { establishments: EstablishmentOption[] }) {
  const form = useRef<HTMLFormElement>(null);
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const files = fd.getAll("images").filter((x): x is File => x instanceof File && x.size > 0);
    if (!files.length) { setMsg({ tone: "danger", text: "Choisissez au moins une image." }); return; }
    fd.delete("images");
    let ok = 0; const errors: string[] = [];
    for (const [i, f] of files.entries()) {
      setBusy(`Envoi ${i + 1} / ${files.length}…`);
      const one = new FormData();
      for (const [k, v] of fd.entries()) one.append(k, v);
      one.set("image", await fit(f));
      const r = await addBackgroundAction(one);
      if (r.ok) ok++; else errors.push(`${f.name} : ${r.message}`);
      if (!r.ok && i === 0 && /Choisissez au moins|Destinataires|Événement/.test(r.message)) break;
    }
    setBusy(null);
    setMsg(errors.length ? { tone: "danger", text: `${pluriel(ok, "fond ajouté")}. ${errors.slice(0, 3).join(" · ")}` } : { tone: "success", text: `${pluriel(ok, "fond ajouté")}.` });
    if (ok) { form.current?.reset(); router.refresh(); }
  }
  return (
    <form ref={form} onSubmit={submit} className="space-y-4" data-background-upload>
      <div className="grid gap-3 sm:grid-cols-2">
        <div><Label htmlFor="bg-theme">Événement</Label>
          <Select id="bg-theme" name="theme" defaultValue="saint_valentin">
            <option value="tous">Tous les événements</option>
            {POSTER_TEMPLATES.map((t) => <option key={t.code} value={t.code}>{t.label}</option>)}
          </Select></div>
        <div><Label htmlFor="bg-images">Images (JPEG, PNG ou WebP, plusieurs à la fois)</Label>
          <label className="flex h-11 cursor-pointer items-center justify-center gap-1.5 rounded-btn border border-dashed border-border-strong bg-surface text-sm font-semibold hover:bg-surface-2">
            <ImagePlus size={16} aria-hidden /> Choisir les images
            <input id="bg-images" name="images" type="file" multiple accept="image/jpeg,image/png,image/webp" className="sr-only" />
          </label></div>
      </div>
      <AudienceFields establishments={establishments} idPrefix="new" />
      <button type="submit" disabled={!!busy} className="inline-flex h-10 items-center rounded-btn bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50">{busy ?? "Ajouter les fonds"}</button>
      {msg && <Alert tone={msg.tone} title={msg.text} />}
      <p className="text-xs text-muted">Conseil : 3 500 × 5 000 pixels environ pour une affiche A3 nette. Laissez de la place pour les textes ; un voile de couleur réglable par le restaurant les rend lisibles.</p>
    </form>
  );
}
