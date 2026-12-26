import type { Metadata } from "next";
import Link from "next/link";
import { AltairMark } from "@/components/brand/logo";
/** Titre propre et non indexé pour toute adresse inconnue (audit du site vitrine SV-21). */
export const metadata: Metadata = { title: { absolute: "Page introuvable · ALTAIR" }, robots: { index: false } };

export default function NotFound() {
  return (
    <main data-auth className="nf-main">
      {/* « @import » écrit dans la page : Next.js joint cette page à tous les écrans du site et de l'application, et une
          feuille importée ou un lien y étaient téléchargés partout, en priorité haute, avant le reste. */}
      <style href="page-introuvable" precedence="default">
        {"@import url(/brand/page-introuvable.css?v=1);"}
      </style>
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
