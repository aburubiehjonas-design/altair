"use client";
/** Les produits rangés par famille, en liste ou en grille. */

import { type CartLine } from "./commun";
import { ShopRow } from "./ligne-produit";
import { useListeProduits } from "./liste-produits";
import type { ComponentProps } from "react";

export function Rayons({
  sections,
  cartById,
  favSet,
  onlySup,
  view,
  canManage,
  sup,
  act,
}: Omit<ComponentProps<typeof ShopRow>, "it" | "line" | "fav"> & {
  sections: ReturnType<typeof useListeProduits>["sections"];
  cartById: Map<string, CartLine>;
  favSet: Set<string>;
}) {
  return (
    <>
      {sections.map((sec) => (
        <section key={sec.family} className="mb-8" data-catalog-family={sec.family}>
          <div className="mb-1 flex items-baseline justify-between gap-3 border-b border-border pb-2 sm:pb-3">
            <h2 className="text-lg font-bold tracking-tight sm:text-xl">{sec.family}</h2>
            <span className="text-sm text-muted">
              {sec.total} produit{sec.total > 1 ? "s" : ""}
            </span>
          </div>
          <ul
            className={
              view === "grille"
                ? "grid grid-cols-2 gap-3 pt-3 md:grid-cols-3 2xl:grid-cols-4"
                : "divide-y divide-border"
            }
          >
            {sec.items.map((it) => (
              <ShopRow
                key={it.itemId}
                it={it}
                line={cartById.get(it.itemId)}
                fav={favSet.has(it.itemId)}
                onlySup={onlySup}
                view={view}
                canManage={canManage}
                sup={sup}
                act={act}
              />
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}
