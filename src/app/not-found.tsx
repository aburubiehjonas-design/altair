import type { Metadata } from "next";
import Link from "next/link";
import { AltairMark } from "@/components/brand/logo";
/** Titre propre et non indexé pour toute adresse inconnue (audit du site vitrine SV-21). */
export const metadata: Metadata = { title: { absolute: "Page introuvable · ALTAIR" }, robots: { index: false } };

export default function NotFound() {
  return (
    <main data-auth className="nf-main">
      {/* Lien, pas d'import : Next ajoutait la feuille importée ici à chaque écran du site et de l'application. */}
      {/* eslint-disable-next-line @next/next/no-css-tags -- React la place dans l'en-tête et attend qu'elle soit lue */}
      <link rel="stylesheet" href="/brand/page-introuvable.css?v=1" precedence="default" />
      <div>
        <AltairMark className="nf-mark" />
        <h1 className="nf-title">Page introuvable</h1>
        <p className="nf-text">Cette adresse n&apos;existe pas, ou la fiche a été supprimée ou déplacée.</p>
        <Link href="/" className="nf-btn">
          Retour à l&apos;accueil
        </Link>
      </div>
    </main>
  );
}
