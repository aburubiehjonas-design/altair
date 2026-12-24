import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { sitePageMeta } from "@/lib/site/social";

export const metadata: Metadata = {
  ...sitePageMeta({
    title: "Page introuvable",
    description:
      "Cette adresse n'existe pas ou plus. Retrouvez les modules d'ALTAIR, la démonstration et les conseils pratiques depuis cette page.",
    path: "/decouvrir",
  }),
  alternates: {},
  robots: { index: false, follow: true },
};

/** Adresses qu'un visiteur obtient en raccourcissant celle d'une page : la liste correspondante existe ailleurs. */
const LISTS: Record<string, string> = { modules: "/decouvrir/ecosysteme", solutions: "/decouvrir/metiers" };

/** Toute adresse inconnue sous /decouvrir : la page introuvable du site (`../not-found.tsx`), avec son menu, au lieu de
 * celle de l'application qui laissait le visiteur dans une impasse (audit 360°, chantier 09, tour 7). */
export default async function UnknownSitePage({ params }: { params: Promise<{ inconnue: string[] }> }) {
  const { inconnue } = await params;
  const list = inconnue.length === 1 && Object.hasOwn(LISTS, inconnue[0]!) ? LISTS[inconnue[0]!] : undefined;
  if (list) permanentRedirect(list);
  notFound();
}
