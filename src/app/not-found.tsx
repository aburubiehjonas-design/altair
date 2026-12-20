import "./decouvrir/site-tailwind.css";
import type { Metadata } from "next";
import Link from "next/link";
import { AltairMark } from "@/components/brand/logo";
import { buttonClass } from "@/components/ui/primitives";
/** Titre propre et non indexé pour toute adresse inconnue (audit du site vitrine SV-21). */
export const metadata: Metadata = { title: { absolute: "Page introuvable · ALTAIR" }, robots: { index: false } };

export default function NotFound() {
  return (
    <main data-auth className="grid min-h-dvh place-items-center bg-canvas px-5 text-center">
      <div>
        <AltairMark className="mx-auto h-11 w-11" />
        <h1 className="mt-6 text-2xl font-semibold tracking-[-0.02em]">Page introuvable</h1>
        <p className="mt-1.5 text-sm text-muted">Cette adresse n&apos;existe pas ou a été déplacée.</p>
        <Link href="/" className={buttonClass("secondary") + " mt-6"}>
          Retour à l&apos;accueil
        </Link>
      </div>
    </main>
  );
}
