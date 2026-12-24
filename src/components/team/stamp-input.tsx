"use client";
import { Img } from "@/components/ui/img";
import { useState } from "react";
import { shrinkPhoto } from "@/lib/web/shrink-photo";

/** Limite du serveur (drawn-signature.ts). */
const MAX_BYTES = 300 * 1024;

const readUrl = (blob: Blob) =>
  new Promise<string>((ok, ko) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => ko(r.error);
    r.readAsDataURL(blob);
  });

/** Image prête à partir : telle quelle si elle est légère, sinon redessinée (photo prise au téléphone, 3 à 5 Mo). */
async function prepare(file: File): Promise<Blob | null> {
  if (file.size <= MAX_BYTES && /^image\/(png|jpeg)$/.test(file.type)) return file;
  for (const maxSide of [1000, 700, 450]) {
    const blob = await shrinkPhoto(file, { maxSide, quality: 0.8 });
    if (blob !== file && blob.size <= MAX_BYTES) return blob;
  }
  return null;
}

/** Choix de l'image du tampon (v0.286) : lue dans le navigateur et envoyée en data URL dans le champ caché `name`. */
export function StampInput({ name, initial }: { name: string; initial: string | null }) {
  const [value, setValue] = useState("");
  const [preview, setPreview] = useState<string | null>(initial);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <div className="flex h-24 w-44 items-center justify-center rounded-xl border border-dashed border-border-strong bg-surface-2 p-2">
        {preview ? (
          <Img
            src={preview}
            alt="Tampon de la société"
            className="max-h-full max-w-full object-contain"
            data-stamp-preview
          />
        ) : (
          <span className="text-xs text-muted">Aucun tampon</span>
        )}
      </div>
      <label className="inline-flex h-8 cursor-pointer items-center rounded-full border border-border bg-surface px-4 text-meta font-semibold text-fg shadow-xs hover:border-border-strong focus-within:ring-2 focus-within:ring-accent">
        {preview ? "Remplacer l'image" : "Choisir une photo ou une image"}
        <input
          type="file"
          accept="image/*"
          className="sr-only"
          data-stamp-file
          onChange={(e) => {
            const file = e.target.files?.[0];
            setError(null);
            if (!file) return;
            // Même fichier choisi deux fois de suite : le navigateur ne prévient que si le champ a été vidé.
            e.target.value = "";
            prepare(file)
              .then(async (blob) => {
                if (!blob) return setError("Image illisible : choisissez une photo ou une image PNG ou JPEG.");
                const url = await readUrl(blob);
                setValue(url);
                setPreview(url);
              })
              .catch(() => setError("Image illisible : choisissez une photo ou une image PNG ou JPEG."));
          }}
        />
      </label>
      <input type="hidden" name={name} value={value} />
      {error && (
        <p role="alert" className="w-full text-xs text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
