"use client";
import { usePathname } from "next/navigation";
import { SubNav } from "@/components/shell/sub-nav";

export interface PurchasingGroup {
  label: string;
  items: { href: string; label: string; also?: string[] }[];
}

/**
 * Onglets du groupe de la page (audit Achats A-01) : affichés sur les pages de liste du groupe seulement (pas sur une
 * commande, un fournisseur ou un inventaire ouverts, qui ont leur flèche retour).
 */
export function PurchasingGroupTabsClient({ groups }: { groups: PurchasingGroup[] }) {
  const path = usePathname();
  const on = (i: PurchasingGroup["items"][number]) => path === i.href || (i.also ?? []).includes(path);
  const g = groups.find((x) => x.items.some(on));
  if (!g || g.items.length < 2) return null;
  return (
    <SubNav
      label={g.label}
      items={g.items.map((i) => ({ href: i.href, label: i.label, exact: true, match: i.also }))}
    />
  );
}
