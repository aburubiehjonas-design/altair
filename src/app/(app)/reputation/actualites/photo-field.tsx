"use client";
import { PhotoPicker } from "@/components/social/photo-picker";

export type PhotoLibrary = {
  photos: { id: string; title: string }[];
  total: number;
  /** Photo déjà choisie à l'ouverture. */
  chosen: string | null;
  /** Elle vient d'être demandée depuis Mes photos. */
  asked: boolean;
  canAdd: boolean;
};

/** Photo facultative d'une actualité : repliée, elle garde le formulaire court au téléphone. */
export function PhotoField({
  establishmentId,
  library,
  label = "Ajouter une photo",
  open = !!library.chosen,
  note,
}: {
  establishmentId: string;
  library: PhotoLibrary;
  label?: string;
  open?: boolean;
  note?: string;
}) {
  return (
    <details className="group" open={open} data-gpost-photo>
      <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1 rounded-btn border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:bg-surface-2 [&::-webkit-details-marker]:hidden">
        {label}
        <span className="hidden font-normal text-success group-has-[[aria-pressed=true]]:inline">(1 choisie)</span>
      </summary>
      <input type="hidden" name="photo" value="1" />
      <div className="mt-3 space-y-3">
        {note && <p className="text-sm text-muted">{note}</p>}
        <PhotoPicker
          multiple={false}
          optional
          establishmentId={establishmentId}
          photos={library.photos.map((p) => ({ ...p, url: `/media/${p.id}?vignette=1`, used: true }))}
          total={library.total}
          initial={library.chosen ? [library.chosen] : []}
          asked={library.asked}
          canAdd={library.canAdd}
          limitNote="les dernières ajoutées"
        />
      </div>
    </details>
  );
}
