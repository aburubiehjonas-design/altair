"use client";
import { useEffect, useRef } from "react";
import { pageZoom } from "@/lib/web/page-zoom";

/**
 * À poser dans une rangée d'onglets qui défile en largeur : amène l'onglet ouvert à l'écran. Au téléphone, « Documents » ou
 * « Absences » restait caché à droite et rien ne disait où l'on était (C02-170). `active` : relance au changement d'onglet.
 * Seule la rangée bouge, jamais la page.
 */
export function ActiveTabInView({ active }: { active: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const row = ref.current?.parentElement;
    const tab = row?.querySelector<HTMLElement>("[aria-current]");
    if (!row || !tab) return;
    const r = row.getBoundingClientRect(),
      t = tab.getBoundingClientRect();
    row.scrollLeft += (t.left - r.left - (r.width - t.width) / 2) / pageZoom(row);
  }, [active]);
  return <span ref={ref} hidden />;
}
