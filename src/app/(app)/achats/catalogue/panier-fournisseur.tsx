"use client";

import Link from "next/link";

import { formatEUR } from "@/lib/finance";

import { SupplierAvatar } from "@/components/purchasing/supplier-avatar";

import {
  type CartGroup,
  type CartLine,
  type CatalogItem,
  type RowActions,
  type Supplier,
  type SupplierOpts,
} from "./commun";
import type { Conseils } from "./panier-groupes";
import { ConseilMinimum, ConseilPlusRapide, ProduitsConseilles } from "./panier-fournisseur-conseils";
import { Commentaire, FicheIncomplete, ProduitsDuPanier } from "./panier-fournisseur-lignes";
import { FrancoEtHeure, JourDeLivraison } from "./panier-fournisseur-livraison";

/** La commande d'un fournisseur dans le panier : franco, date de livraison, conseils, lignes et commentaire. */
export function CartSupplierCard({
  g,
  o,
  items,
  cart,
  byId,
  sup,
  advice,
  faster,
  today,
  time,
  canManage,
  setLine,
  setOpt,
  moveFaster,
}: {
  g: CartGroup;
  /** Date et commentaire choisis pour ce fournisseur. */
  o: SupplierOpts;
  items: CatalogItem[];
  cart: CartLine[];
  byId: Map<string, CatalogItem>;
  sup: Map<string, Supplier>;
  today: string;
  time: string;
  canManage: boolean;
  setLine: RowActions["setLine"];
  setOpt: (sid: string, patch: Partial<SupplierOpts>) => void;
  moveFaster: (m: Conseils["faster"][number]) => void;
} & Conseils) {
  return (
    <section
      className="min-w-0 rounded-3xl border border-border bg-surface p-4 shadow-xs sm:p-5"
      data-cart-supplier={g.s.name}
    >
      <div className="flex items-center gap-3">
        <SupplierAvatar id={g.s.id} name={g.s.name} logo={g.s.logo} />
        <Link
          href={`/fournisseurs/${g.s.id}`}
          className="min-w-0 flex-1 truncate text-lg font-bold text-accent underline-offset-4 hover:underline"
        >
          {g.s.name}
        </Link>
        <p className="num text-lg font-bold">{formatEUR(g.ht)}</p>
      </div>
      <FrancoEtHeure g={g} time={time} canManage={canManage} />
      {/* Date de livraison (v0.301, demande du porteur) : un seul bouton ; il ouvre les jours où ce fournisseur peut livrer. */}
      <JourDeLivraison g={g} o={o} today={today} time={time} setOpt={setOpt} />
      <ConseilMinimum g={g} cart={cart} byId={byId} sup={sup} advice={advice} setLine={setLine} />
      <ConseilPlusRapide g={g} sup={sup} faster={faster} moveFaster={moveFaster} />
      <ProduitsDuPanier g={g} setLine={setLine} />
      <ProduitsConseilles g={g} items={items} cart={cart} setLine={setLine} />
      <Commentaire g={g} o={o} setOpt={setOpt} />
      <FicheIncomplete g={g} />
    </section>
  );
}
