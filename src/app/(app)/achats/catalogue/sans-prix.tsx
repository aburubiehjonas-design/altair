"use client";

import { ChevronDown } from "lucide-react";
import { useMemo } from "react";
import { LienIci } from "@/components/ui/lien-ici";
import { pluriel } from "@/lib/format/pluriel";
import { searchRank } from "@/lib/purchasing/product-search";

/** [id, nom] : un tableau court, la page reste légère avec un gros catalogue. */
export type UnpricedItem = readonly [id: string, name: string];

/** Au-delà, la recherche retrouve le produit plus vite qu'une liste. */
const MAX = 30;

/**
 * Produits suivis sans aucun prix (C03-294) : ils n'étaient ni dans la liste ni dans la recherche, sans un mot. Dits ici, avec le
 * chemin pour leur donner un prix ; ouverts d'office quand la recherche en trouve un.
 */
export function UnpricedItems({ items, q }: { items: readonly UnpricedItem[]; q: string }) {
  const typed = q.trim();
  const found = useMemo(
    () => (typed ? items.filter(([, name]) => searchRank(name, null, typed) !== null) : items),
    [items, typed],
  );
  if (!found.length) return null;
  const many = found.length > 1;
  return (
    <details
      key={typed ? "recherche" : "tout"}
      open={!!typed}
      className="group mt-4 rounded-2xl border border-border bg-surface px-4 py-1 text-sm"
      data-unpriced
    >
      <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-3 py-2.5 font-medium">
        <span>
          {pluriel(found.length, "produit sans prix", "produits sans prix")}, {many ? "absents" : "absent"} de la liste
        </span>
        <ChevronDown className="h-4 w-4 shrink-0 group-open:rotate-180" aria-hidden />
      </summary>
      <p className="text-muted">
        Ajoutez {many ? "leur" : "son"} prix chez un fournisseur : {many ? "ils apparaîtront" : "il apparaîtra"} dans la
        liste.
      </p>
      <ul className="pb-2">
        {found.slice(0, MAX).map(([id, name]) => (
          <li key={id}>
            <LienIci
              href={`/stocks/produits/${id}`}
              className="flex min-h-11 items-center break-words underline-offset-4 hover:underline"
            >
              {name}
            </LienIci>
          </li>
        ))}
      </ul>
      {found.length > MAX && (
        <p className="pb-3 text-muted">Et {pluriel(found.length - MAX, "autre")} : cherchez leur nom ci-dessus.</p>
      )}
    </details>
  );
}
