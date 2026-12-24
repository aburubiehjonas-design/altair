"use client";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import type { ComponentProps } from "react";
import { avecVue } from "@/lib/web/vue-gardee";

/** Pastille d'un autre restaurant : elle garde la période, l'onglet et le filtre affichés (audit 360°, chantier 11, lot 21). */
export function RestaurantLink({ href, ...props }: Omit<ComponentProps<typeof Link>, "href"> & { href: string }) {
  const path = usePathname();
  const params = useSearchParams();
  return <Link href={avecVue(href, path, params.entries())} {...props} />;
}
