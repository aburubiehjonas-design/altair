"use client";
import type { ComposerProps } from "./composer-commun";
import { CarteHashtags, CartePhotos, CarteQuand, CarteTexte } from "./composer-contenu";
import { CarteApercu, CarteControle } from "./composer-envoi";
import { useRedaction } from "./composer-etat";
import { CarteSujet } from "./composer-sujet";

/** Préparer (v0.791) : sujet → texte chinois, traduction, hashtags, photos, contrôle. Le serveur refait le contrôle. */
export function XhsComposer(p: ComposerProps) {
  const r = useRedaction(p);
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(280px,1fr)]" data-xhs-composer>
      <div className="grid min-w-0 gap-4">
        <CarteSujet r={r} p={p} />
        <CartePhotos r={r} p={p} />
        <CarteTexte r={r} />
        <CarteHashtags r={r} />
        <CarteQuand r={r} p={p} />
      </div>
      <div className="grid min-w-0 gap-4 lg:sticky lg:top-20">
        <CarteApercu r={r} />
        <CarteControle r={r} p={p} />
      </div>
    </div>
  );
}
