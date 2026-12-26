"use client";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { ImgOr } from "@/components/ui/img-or";
import { startTransition, useActionState, useState } from "react";
import { Package, Trash2 } from "lucide-react";
import { Alert } from "@/components/ui/primitives";
import { IDLE } from "@/components/ui/action-form";
import { PhotoButtons } from "@/components/purchasing/photo-buttons";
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
  const send = async (file: File) => {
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
  // Photo et boutons côte à côte au téléphone et sur tablette : la fiche et les prix arrivent plus vite (C03-245, C03-262).
  return (
    <div data-product-photo className="max-xl:flex max-xl:items-center max-xl:gap-4">
      <div className="grid aspect-square w-full max-w-56 shrink-0 max-xl:max-w-36 max-sm:max-w-28 place-items-center overflow-hidden rounded-2xl border border-border bg-surface-2/60">
        <ImgOr
          src={src}
          fallback={
            <span className="grid justify-items-center gap-2 p-3 text-center text-xs text-muted">
              <Package className="h-8 w-8" aria-hidden />
              La photo ne s&apos;affiche pas pour le moment.
            </span>
          }
          alt={`Photo : ${name}`}
          className={photo ? "h-full w-full object-cover" : "h-1/2 w-1/2 object-contain"}
        />
      </div>
      <div className="min-w-0">
        <p className="mt-2 text-xs text-muted">
          {own
            ? "Photo déposée par le restaurant."
            : src.startsWith("/produits/phototheque/")
              ? "Photo de la photothèque ALTAIR, choisie d'après le nom."
              : "Photo trouvée automatiquement d'après le nom."}
        </p>
        {canManage && (
          <div className="mt-3">
            <PhotoButtons
              onFile={(f) => void send(f)}
              busy={busy ? "Réduction…" : pending ? "Envoi…" : null}
              message={s.message}
              choose={own ? "Changer la photo" : "Mettre ma photo"}
            >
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
            </PhotoButtons>
          </div>
        )}
        <div aria-live="polite" className="mt-2 empty:hidden">
          {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
        </div>
      </div>
    </div>
  );
}
