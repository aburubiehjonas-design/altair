"use client";
import { FileDrop } from "@/components/purchasing/file-drop";
import { useRef, useState } from "react";
import { Camera } from "lucide-react";
import { Label, buttonClass } from "@/components/ui/primitives";
import { shrinkPhoto } from "@/lib/web/shrink-photo";

/** Assez net pour lire un tarif, sous la limite d'envoi. */
export const READ_PHOTO = { maxSide: 2000, quality: 0.85 };

/**
 * Zone où déposer la mercuriale à la souris (ou toucher pour choisir le fichier) : le fichier déposé est lu aussitôt (v0.206).
 */
export function PriceDrop({ reading }: { reading: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [name, setName] = useState<string | null>(null);
  const take = async (files: FileList | null) => {
    const raw = files?.[0];
    if (!raw || !input.current) return;
    setName(raw.name);
    // Photo de téléphone réduite dans le navigateur (2 000 px, JPEG) : sous la limite d'envoi et lue plus vite.
    const blob = raw.type.startsWith("image/") ? await shrinkPhoto(raw, READ_PHOTO) : raw;
    const f = blob === raw ? raw : new File([blob], raw.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
    const dt = new DataTransfer();
    dt.items.add(f);
    input.current.files = dt.files;
    input.current.form?.requestSubmit();
  };
  return (
    <div>
      <Label htmlFor="t-file" required>
        Mercuriale (photo, PDF ou Excel)
      </Label>
      <FileDrop
        htmlFor="t-file"
        name={name}
        reading={reading}
        hint="ou touchez pour choisir une photo ou un fichier"
        onFiles={(f) => void take(f)}
      />
      <input
        ref={input}
        id="t-file"
        name="file"
        type="file"
        accept=".xlsx,.csv,.txt,.pdf,image/*"
        required
        className="sr-only"
        onChange={(e) => {
          const f = e.target.files;
          if (!f?.length) return;
          if (f[0]!.type.startsWith("image/")) void take(f);
          else {
            setName(f[0]!.name);
            e.target.form?.requestSubmit();
          }
        }}
      />
      {/* L'appli Android ne propose pas l'appareil photo dans le choix d'un fichier : bouton à part, au doigt seulement. */}
      <label
        className={`${buttonClass("secondary", "sm")} mt-2 hidden w-full cursor-pointer justify-center focus-within:ring-2 focus-within:ring-accent pointer-coarse:inline-flex`}
        data-price-camera
      >
        <Camera className="h-4 w-4" aria-hidden /> Prendre une photo
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          capture="environment"
          className="sr-only"
          onChange={(e) => {
            if (e.target.files?.length) void take(e.target.files);
          }}
        />
      </label>
    </div>
  );
}
