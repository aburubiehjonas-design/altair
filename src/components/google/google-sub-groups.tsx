"use client";
import { usePathname } from "next/navigation";
import { subPageActive, useRegisterSubPages } from "@/components/shell/sub-pages";
import { AVIS_PAGES, REFERENCEMENT_PAGES } from "./google-pages";

/** Second niveau du sous-menu Google : les pages du groupe ouvert (Avis ou Référencement), sous l'entrée active. */
export function GoogleSubGroups() {
  const path = usePathname();
  const group = AVIS_PAGES.some((i) => subPageActive(path, i))
    ? AVIS_PAGES
    : REFERENCEMENT_PAGES.some((i) => subPageActive(path, i))
      ? REFERENCEMENT_PAGES
      : null;
  useRegisterSubPages(group === AVIS_PAGES ? "Avis" : "Référencement", group ?? [], 1, group !== null);
  return null;
}
