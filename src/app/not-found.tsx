import type { Metadata } from "next";
import Link from "next/link";
import { AltairMark } from "@/components/brand/logo";
import { buttonClass } from "@/components/ui/primitives";
/** Titre propre et non indexé pour toute adresse inconnue (audit du site vitrine SV-21). */
export const metadata: Metadata = { title: { absolute: "Page introuvable · ALTAIR" }, robots: { index: false } };

export default function NotFound() {
  return (
    <main className="relative grid min-h-dvh place-items-center overflow-hidden px-4 text-center">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(42%_46%_at_50%_42%,var(--accent-soft),transparent_72%)]"
      />
      <div className="page-enter relative">
        <AltairMark className="mx-auto h-14 w-14" />
        <p className="mt-6 text-xs font-semibold uppercase tracking-[0.2em] text-accent">404</p>
        <h1 className="mt-2 text-3xl font-bold tracking-[-0.03em]">Page introuvable</h1>
        <p className="mt-2 text-sm text-muted">Cette adresse n&apos;existe pas ou a été déplacée.</p>
        <Link href="/" className={buttonClass("secondary") + " mt-6"}>
          Retour à l&apos;accueil
        </Link>
      </div>
    </main>
  );
}
