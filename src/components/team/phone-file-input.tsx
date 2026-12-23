"use client";
import { useEffect, useRef, useState } from "react";
import { Camera, FileCheck2 } from "lucide-react";

/**
 * Choix d'un fichier dans Mon espace (v0.679 : Mon transport, Envoyer un document) : une grande zone à toucher au lieu du
 * bouton natif du téléphone, avec le nom du fichier choisi. Le champ reste un vrai `<input type="file">` du formulaire.
 */
export function PhoneFileInput({
  id,
  name,
  accept = "application/pdf,image/*",
  title = "Prendre une photo ou choisir un PDF",
  hint,
  prepare,
}: {
  id: string;
  name: string;
  accept?: string;
  title?: string;
  hint: string;
  /** Allège la photo avant l'envoi (facultatif). */
  prepare?: (input: HTMLInputElement) => void;
}) {
  const [file, setFile] = useState<string | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const form = ref.current?.form;
    if (!form) return;
    const clear = () => setFile(null);
    form.addEventListener("reset", clear);
    return () => form.removeEventListener("reset", clear);
  }, []);
  return (
    <div className="@container">
      <label
        htmlFor={id}
        className={
          file
            ? "flex cursor-pointer items-center gap-3 rounded-xl border border-ok bg-ok-soft px-3.5 py-3"
            : "flex cursor-pointer items-center gap-3 rounded-xl border border-dashed border-border-strong bg-surface-2 px-3.5 py-3 hover:border-accent"
        }
        data-pass-file
      >
        <span
          className={
            file
              ? "flex size-10 @max-[12rem]:hidden shrink-0 items-center justify-center rounded-full bg-ok text-white"
              : "flex size-10 @max-[12rem]:hidden shrink-0 items-center justify-center rounded-full bg-accent text-white"
          }
          aria-hidden
        >
          {file ? <FileCheck2 className="size-5" /> : <Camera className="size-5" />}
        </span>
        <span className="min-w-0 flex-1">
          <span
            className={file ? "block truncate text-sm font-semibold text-fg" : "block text-sm font-semibold text-fg"}
          >
            {file ?? title}
          </span>
          <span className="block text-xs text-muted">{file ? "Toucher pour changer" : hint}</span>
        </span>
        <input
          ref={ref}
          id={id}
          name={name}
          type="file"
          accept={accept}
          required
          className="sr-only"
          onChange={(e) => {
            setFile(e.target.files?.[0]?.name ?? null);
            prepare?.(e.currentTarget);
          }}
        />
      </label>
    </div>
  );
}
