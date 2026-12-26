"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useSyncExternalStore, type ComponentProps } from "react";
import { resteIci } from "@/lib/web/establishment-choice";

/** Restaurant de la fiche ouverte, donné par `RestaurantFiche` : les onglets sont dans la mise en page, au-dessus d'elle. */
let fiche: string | null = null;
const abonnes = new Set<() => void>();
const publier = (id: string | null) => {
  fiche = id;
  abonnes.forEach((f) => f());
};
const suivre = (f: () => void) => {
  abonnes.add(f);
  return () => void abonnes.delete(f);
};

/** À poser dans une fiche (…/[id]) : son retour et ses onglets restent sur son restaurant (C11-101). */
export function RestaurantFiche({ id }: { id: string | null | undefined }) {
  useEffect(() => {
    publier(id ?? null);
    return () => publier(null);
  }, [id]);
  return null;
}

/** Adresse gardée sur le restaurant de la page ouverte (« ?e= »), ou de la fiche ouverte. */
export function useResteIci() {
  // Hors de l'application (rendu d'un test, page sans routeur), Next.js rend null.
  const adresse = useSearchParams();
  const venu = useSyncExternalStore(
    suivre,
    () => fiche,
    () => null,
  );
  const e = adresse?.get("e") ?? null;
  const ici = venu ?? adresse?.get("ici") ?? null;
  return (href: string) => (e ? resteIci(href, e) : resteIci(href, ici, "ici"));
}

/** Lien qui reste sur le restaurant de la page ouverte (C11-099). */
export function LienIci({ href, ...props }: Omit<ComponentProps<typeof Link>, "href"> & { href: string }) {
  return <Link href={useResteIci()(href)} {...props} />;
}
