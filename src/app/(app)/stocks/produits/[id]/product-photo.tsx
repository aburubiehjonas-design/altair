"use client";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { Img } from "@/components/ui/img";
import { startTransition, useActionState, useState } from "react";
import { ImagePlus, Trash2 } from "lucide-react";
import { Alert } from "@/components/ui/primitives";
import { IDLE } from "@/components/ui/action-form";
import { shrinkPhoto } from "@/lib/web/shrink-photo";
import { setItemPhotoAction } from "./photo-actions";

const small =
  "inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-btn border border-border bg-surface px-3 text-meta font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50";

/** Photo du produit : automatique par défaut, ou celle du restaurant (prise au téléphone, réduite avant l'envoi). */
export function ProductPhoto({
  itemId,
  name,
  src,
  own,
  canManage,
}: {
  itemId: string;
  name: string;
  src: string;
  own: boolean;
  canManage: boolean;
}) {
  const [s, action, pending] = useActionState(sansCoupure(setItemPhotoAction), IDLE);
  const [busy, setBusy] = useState(false);
  const photo =
    src.startsWith("/media/") || src.startsWith("/produits/photo/") || src.startsWith("/produits/phototheque/");
  const send = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    let blob: Blob = file;
    try {
      blob = await shrinkPhoto(file);
    } catch {
      /* envoi tel quel */
    }
    setBusy(false);
    const fd = new FormData();
    fd.set("id", itemId);
    fd.set("photo", new File([blob], "produit.jpg", { type: blob.type || "image/jpeg" }));
    startTransition(() => action(fd));
  };
  return (
    <div data-product-photo>
      <div className="grid aspect-square w-full max-w-56 place-items-center overflow-hidden rounded-2xl border border-border bg-surface-2/60">
        <Img
          src={src}
          alt={`Photo : ${name}`}
          className={photo ? "h-full w-full object-cover" : "h-1/2 w-1/2 object-contain"}
        />
      </div>
      <p className="mt-2 text-xs text-muted">
        {own
          ? "Photo déposée par le restaurant."
          : src.startsWith("/produits/phototheque/")
            ? "Photo de la photothèque ALTAIR, choisie d'après le nom."
            : "Photo trouvée automatiquement d'après le nom."}
      </p>
      {canManage && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <label className={small}>
            <ImagePlus size={16} aria-hidden />{" "}
            {busy ? "Réduction…" : pending ? "Envoi…" : own ? "Changer la photo" : "Mettre ma photo"}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              capture="environment"
              className="sr-only"
              disabled={busy || pending}
              onChange={(e) => void send(e.target.files?.[0])}
              data-product-photo-input
            />
          </label>
          {own && (
            <button
              type="button"
              className={small}
              disabled={pending}
              onClick={() => {
                const fd = new FormData();
                fd.set("id", itemId);
                fd.set("remove", "1");
                startTransition(() => action(fd));
              }}
            >
              <Trash2 size={16} aria-hidden /> Revenir à la photo automatique
            </button>
          )}
        </div>
      )}
      <div aria-live="polite" className="mt-2 empty:hidden">
        {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
      </div>
    </div>
  );
}
