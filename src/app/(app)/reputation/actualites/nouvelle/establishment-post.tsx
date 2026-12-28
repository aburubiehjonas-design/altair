"use client";
import { useState } from "react";
import { deLieu } from "@/lib/format/lieu";
import { useChanged } from "@/lib/react/use-changed";
import { Alert, Label, Select } from "@/components/ui/primitives";
import { PhotoPicker } from "@/components/social/photo-picker";
import { PostFields, type PostFieldValues } from "../post-fields";

export type PostEstablishment = {
  id: string;
  name: string;
  ctaType: string | null;
  ctaUrl: string | null;
  /** Ce qui empêche l'envoi pour cet établissement ; null si tout est prêt. */
  notReady: { text: string; tone: "demo" | "warning" } | null;
};

/**
 * Établissement d'une nouvelle actualité : le bouton « Réserver » et l'avertissement suivent le choix. Le lien de
 * réservation du premier restaurant restait sur l'actualité du second (audit 360°, chantier 21, tour 18).
 */
export function EstablishmentPost({
  establishments,
  selected,
  v,
  library,
}: {
  establishments: PostEstablishment[];
  selected: string;
  v: Omit<PostFieldValues, "ctaType" | "ctaUrl">;
  /** Photothèque du restaurant ouvert (`selected`). */
  library: {
    photos: { id: string; title: string }[];
    total: number;
    chosen: string | null;
    asked: boolean;
    canAdd: boolean;
  };
}) {
  const [id, setId] = useState(selected);
  // Restaurant changé dans l'en-tête : la page n'est pas rechargée, le formulaire suit (audit 360°, C11-087).
  if (useChanged(selected)) setId(selected);
  const est = establishments.find((e) => e.id === id) ?? establishments[0]!;
  return (
    <>
      {est.notReady && <Alert tone={est.notReady.tone} title={est.notReady.text} />}
      <div>
        <Label htmlFor="establishmentId" required>
          Établissement
        </Label>
        <Select id="establishmentId" name="establishmentId" value={est.id} onChange={(e) => setId(e.target.value)}>
          {establishments.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </Select>
      </div>
      <PostFields
        v={{ ...v, ctaType: est.ctaType, ctaUrl: est.ctaUrl }}
        otherLinks={establishments.flatMap((e) => (e.ctaUrl ? [e.ctaUrl] : []))}
      />
      <details className="group" open={!!library.chosen} data-gpost-photo>
        <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1 rounded-btn border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:bg-surface-2 [&::-webkit-details-marker]:hidden">
          Ajouter une photo
          <span className="hidden font-normal text-success group-has-[[aria-pressed=true]]:inline">(1 choisie)</span>
        </summary>
        <div className="mt-3">
          {est.id === selected ? (
            <PhotoPicker
              multiple={false}
              optional
              establishmentId={est.id}
              photos={library.photos.map((p) => ({ ...p, url: `/media/${p.id}?vignette=1`, used: true }))}
              total={library.total}
              initial={library.chosen ? [library.chosen] : []}
              asked={library.asked}
              canAdd={library.canAdd}
              limitNote="les dernières ajoutées"
            />
          ) : (
            <p className="text-sm text-muted">
              Pour joindre une photo {deLieu(est.name)}, ouvrez d&apos;abord ce restaurant depuis Actualités Google.
            </p>
          )}
        </div>
      </details>
    </>
  );
}
