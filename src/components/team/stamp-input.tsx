"use client";
import { Img } from "@/components/ui/img";
import { useState } from "react";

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
      <label className="inline-flex h-9 cursor-pointer items-center rounded-full border border-border bg-surface px-4 text-meta font-semibold text-fg shadow-xs hover:border-border-strong">
        {preview ? "Remplacer l'image" : "Choisir l'image (PNG ou JPEG)"}
        <input
          type="file"
          accept="image/png,image/jpeg"
          className="sr-only"
          data-stamp-file
          onChange={(e) => {
            const file = e.target.files?.[0];
            setError(null);
            if (!file) return;
            if (file.size > 300 * 1024) {
              setError("Image trop lourde : 300 Ko au plus.");
              return;
            }
            const r = new FileReader();
            r.onload = () => {
              const url = String(r.result);
              setValue(url);
              setPreview(url);
            };
            r.readAsDataURL(file);
          }}
        />
      </label>
      <input type="hidden" name={name} value={value} />
      {error && <p className="w-full text-xs text-danger">{error}</p>}
    </div>
  );
}
