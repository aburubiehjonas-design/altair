"use client";
import { useEffect, useRef, useState } from "react";
import { loadImageOrGone } from "@/lib/react/use-loaded-image";
import { avecReprises, estCoupureReseau, selonPanne } from "@/lib/web/coupure-reseau";
import { useRouter } from "next/navigation";
import { layoutVisual } from "@/lib/studio/mise-en-page";
import type { Brand, StudioTemplate } from "@/lib/studio/rules";
import { canvasMeasure, paint } from "@/lib/studio/paint";
import { attachImageAction } from "./actions";
import { pluriel } from "@/lib/format/pluriel";

export type PendingImage = {
  id: string;
  format: "carre" | "portrait" | "facebook" | "story";
  template: StudioTemplate;
  content: unknown;
  brand: Brand;
  photoUrl: string | null;
  logoUrl: string | null;
};

/**
 * Dessine dans le navigateur les images des publications qui n'en ont pas encore (publications automatiques,
 * visuels programmés), avec le même moteur que le Studio, puis les enregistre. Aucun service externe.
 */
export function ImageRenderer({ items }: { items: PendingImage[] }) {
  const router = useRouter();
  const started = useRef(false);
  const [state, setState] = useState<{ done: number; errors: string[] }>({ done: 0, errors: [] });
  useEffect(() => {
    if (started.current || !items.length) return;
    started.current = true;
    void (async () => {
      await document.fonts?.ready;
      let done = 0;
      const errors: string[] = [];
      for (const it of items) {
        try {
          const canvas = document.createElement("canvas");
          const c = canvas.getContext("2d");
          if (!c) throw new Error("Dessin impossible sur cet appareil.");
          const [photo, logo] = await Promise.all([
            it.photoUrl ? avecReprises(() => loadImageOrGone(it.photoUrl!)) : null,
            it.logoUrl ? avecReprises(() => loadImageOrGone(it.logoUrl!)) : null,
          ]);
          // Chargé seulement s'il y a une image à dessiner (C10-071).
          const { parseContent } = await avecReprises(() => import("@/lib/studio/content-schema"));
          const content = parseContent(it.template, it.content);
          const layout = layoutVisual({
            content,
            format: it.format,
            brand: { ...it.brand, hasLogo: it.brand.hasLogo && !!logo },
            hasPhoto: !!photo,
            measure: canvasMeasure(c),
          });
          canvas.width = layout.width;
          canvas.height = layout.height;
          paint(c, layout, { photo, logo });
          const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/png"));
          if (!blob) throw new Error("Export PNG impossible.");
          const f = new FormData();
          f.set("image", new File([blob], "publication.png", { type: "image/png" }));
          const r = await avecReprises(() => attachImageAction(it.id, f));
          if (!r.ok) throw new Error(r.message ?? "Enregistrement refusé.");
          done++;
          setState({ done, errors: [...errors] });
        } catch (e) {
          errors.push(
            estCoupureReseau(e)
              ? selonPanne(e, "Pas de connexion : l'image sera préparée à la prochaine ouverture de cette page.")
              : e instanceof Error
                ? e.message
                : "Erreur",
          );
          setState({ done, errors: [...errors] });
        }
      }
      if (done) router.refresh();
    })();
  }, [items, router]);
  if (!items.length) return null;
  return (
    <p className="mb-3 text-xs text-muted" aria-live="polite" data-image-renderer>
      Préparation des images : {state.done} sur {items.length}
      {state.errors.length ? ` · ${pluriel(state.errors.length, "erreur")} : ${state.errors[0]}` : ""}
    </p>
  );
}
