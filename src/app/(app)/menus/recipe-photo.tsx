"use client";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { ImgOr } from "@/components/ui/img-or";
import { startTransition, useActionState, useState } from "react";
import { Trash2 } from "lucide-react";
import { Alert } from "@/components/ui/primitives";
import { IDLE } from "@/components/ui/action-form";
import { PhotoButtons } from "@/components/purchasing/photo-buttons";
import { shrinkPhoto } from "@/lib/web/shrink-photo";
import { setRecipePhotoAction } from "./photo-actions";

const small =
  "inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-btn border border-border bg-surface px-3 text-meta font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2 disabled:cursor-not-allowed disabled:opacity-50";

/** Photo du plat : prise au téléphone, réduite avant l'envoi, rangée dans la médiathèque. */
export function RecipePhoto({
  recipeId,
  name,
  photoUrl,
  canManage,
}: {
  recipeId: string;
  name: string;
  photoUrl: string | null;
  canManage: boolean;
}) {
  const [s, action, pending] = useActionState(sansCoupure(setRecipePhotoAction), IDLE);
  const [busy, setBusy] = useState(false);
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
    fd.set("id", recipeId);
    fd.set("photo", new File([blob], "plat.jpg", { type: blob.type || "image/jpeg" }));
    startTransition(() => action(fd));
  };
  return (
    <div>
      {photoUrl ? (
        <ImgOr
          src={photoUrl}
          fallback={
            <div className="grid aspect-[4/3] w-full place-items-center rounded-2xl border border-dashed border-border-strong bg-surface/60 p-3 text-center text-sm text-muted">
              La photo ne s&apos;affiche pas pour le moment.
            </div>
          }
          alt={`Photo du plat : ${name}`}
          className="aspect-[4/3] w-full rounded-2xl border border-border bg-surface-2 object-cover"
          data-recipe-photo
        />
      ) : (
        <div className="grid aspect-[4/3] w-full place-items-center rounded-2xl border border-dashed border-border-strong bg-surface/60 text-sm text-muted">
          Aucune photo du plat
        </div>
      )}
      {canManage && (
        <div className="mt-3 print:hidden">
          <PhotoButtons
            onFile={(f) => void send(f)}
            busy={busy ? "Réduction…" : pending ? "Envoi…" : null}
            message={s.message}
            choose={photoUrl ? "Changer la photo" : "Ajouter une photo"}
          >
            {photoUrl && (
              <button
                type="button"
                className={small}
                disabled={pending}
                onClick={() => {
                  const fd = new FormData();
                  fd.set("id", recipeId);
                  fd.set("remove", "1");
                  startTransition(() => action(fd));
                }}
              >
                <Trash2 size={16} aria-hidden /> Retirer
              </button>
            )}
          </PhotoButtons>
        </div>
      )}
      <div aria-live="polite" className="mt-2 empty:hidden">
        {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
      </div>
    </div>
  );
}
