"use client";
import { usePathname } from "next/navigation";
import type { SubPage } from "@/components/shell/sub-pages";

/** Vrai sur une page rangée sous une entrée du sous-menu (« Écrire une actualité » sous « Actualités Google »). */
export const underEntry = (path: string, items: readonly SubPage[]) =>
  items.some((i) => !i.exact && path.startsWith(`${i.href.split("?")[0]}/`));

/**
 * Dès le rendu serveur, signale que le bouton « Page ▾ » montre déjà la page parente : au téléphone, le lien « ‹ Google »
 * s'affichait puis disparaissait, et toute la page remontait de 44 px pendant qu'on visait un bouton (CLS 0,035 en 4G).
 */
export function GoogleParentShown({ items }: { items: SubPage[] }) {
  return underEntry(usePathname(), items) ? <span hidden data-subnav-active /> : null;
}
