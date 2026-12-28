"use client";

import { pluriel } from "@/lib/format/pluriel";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { parseStringList, useStored, writeStored } from "@/lib/react/use-stored";

import { isDeliverable } from "@/lib/purchasing/order-day";
import { closeNote } from "@/lib/purchasing/product-search";

import { Money, formatEUR } from "@/lib/finance";

import { LostCartLines } from "@/components/purchasing/lost-cart-lines";
import { RepackedCartLines } from "@/components/purchasing/repacked-cart-lines";

import { type PosteBudgetView } from "@/components/purchasing/budget-bar";
import { budgetGauge, guessCostCenter, type CostCenter } from "@/lib/purchasing/cost-centers";

import { amountAt, proposedFor } from "@/lib/purchasing/cart-packs";

import { type CatalogItem, type RowActions, type Supplier, type SupplierOpts } from "./commun";
import { CatalogPages, CatalogToolbar } from "./barre-produits";
import { useListeProduits } from "./liste-produits";
import { CartAside, CartBanner } from "./panier-apercu";
import { useConseils, useGroupes } from "./panier-groupes";
import { usePanierPartage } from "./panier-partage";
import { CartDone } from "./panier-valide";
import { type UnpricedItem, UnpricedItems } from "./sans-prix";
import { SupplierDrawer } from "./volet-fournisseurs";
import { useEnvoiPanier } from "./envoi-panier";
import { OngletsCommande } from "./onglets-commande";
import { PanierOuvert } from "./panier-ouvert";
import { Rayons } from "./rayons";
export type { ShopItem } from "./commun";

export function CatalogShop({
  establishmentId,
  canManage,
  canApprove = false,
  budgets = [],
  today,
  time,
  families,
  familyImages,
  itemsJson,
  unpriced = [],
  suppliers,
  recherche = "",
}: {
  establishmentId: string;
  /** Recherche demandée par le lien qui ouvre la page (« ?q= »). */
  recherche?: string;
  canManage: boolean;
  canApprove?: boolean;
  budgets?: PosteBudgetView[];
  today: string;
  time: string;
  families: string[];
  familyImages?: Readonly<Record<string, string>>;
  /** Produits en texte JSON (v0.677), champs vides omis (absents = null). */
  itemsJson: string;
  /** Produits suivis sans aucun prix : pas commandables ici, mais annoncés. */
  unpriced?: readonly UnpricedItem[];
  suppliers: Supplier[];
}) {
  const items = useMemo(() => JSON.parse(itemsJson) as CatalogItem[], [itemsJson]);
  const sup = useMemo(() => new Map(suppliers.map((s) => [s.id, s])), [suppliers]);
  const byId = useMemo(() => new Map(items.map((i) => [i.itemId, i])), [items]);
  const [open, setOpen] = useState(false);
  const ouvrirPanier = useCallback(() => setOpen(true), []);
  const { cart, setCart, setLine, offline, sharedBy, lost, setLost, repacked, setRepacked, push } = usePanierPartage({
    establishmentId,
    canManage,
    items,
    byId,
    ouvrirPanier,
  });
  const [drawer, setDrawer] = useState(false);
  const storedView = useStored("altair.achats.vue");
  const view: "liste" | "grille" = storedView === "grille" ? "grille" : "liste";
  const setView = (v: "liste" | "grille") => writeStored("altair.achats.vue", v);
  const [opts, setOpts] = useState<Record<string, SupplierOpts>>({});
  const favKey = `altair.favoris.${establishmentId}`;
  const [email, setEmail] = useState(true);

  const favsRaw = useStored(favKey);
  const favs = useMemo(() => parseStringList(favsRaw), [favsRaw]);
  const toggleFav = (id: string) =>
    writeStored(favKey, JSON.stringify(favs.includes(id) ? favs.filter((x) => x !== id) : [...favs, id]));

  const cartById = useMemo(() => new Map(cart.map((l) => [l.itemId, l])), [cart]);
  const add = (it: CatalogItem, supplierId?: string) => {
    const sid = supplierId ?? it.cheapest ?? it.offers[0]!.supplierId;
    setLine(it.itemId, sid, proposedFor(it, sid));
  };
  // Gestes passés aux lignes mémorisées (v0.666) : un seul objet pour toute la vie de la page, qui appelle la version à jour.
  const latest = useRef({ setLine, add, toggleFav });
  useEffect(() => {
    latest.current = { setLine, add, toggleFav };
  });
  const act = useMemo<RowActions>(
    () => ({
      setLine: (a, b, c) => latest.current.setLine(a, b, c),
      add: (it, sid) => latest.current.add(it, sid),
      toggleFav: (id) => latest.current.toggleFav(id),
    }),
    [],
  );

  const liste = useListeProduits({ items, families, familyImages, favs, recherche });
  const { closeTo, favOnly, onlySup, setOnlySup, favSet, shown, sections, showAll, pages, current, top } = liste;

  const groups = useGroupes(cart, byId, sup);
  // Frais de livraison compris, comme sur les bons et dans le budget : sans eux, un panier annoncé sous le budget partait
  // « à valider ».
  const fees = Money.sum(groups.map((g) => g.fee));
  const total = Money.sum(groups.map((g) => g.ht)).add(fees);
  // Poste (v0.401) : deviné tout seul d'après les produits du panier (boissons → bar, entretien → entretien…), modifiable d'un geste.
  const [posteChoice, setPosteChoice] = useState<CostCenter | null>(null);
  const autoPoste = useMemo(
    () => guessCostCenter(groups.flatMap((g) => g.lines.map((x) => ({ family: x.it.family, amountHt: x.ht })))),
    [groups],
  );
  const poste = posteChoice ?? autoPoste;
  const posteBudget = budgets.find((b) => b.costCenter === poste && b.budget);
  const posteGauge = posteBudget
    ? budgetGauge(Money.of(posteBudget.budget!), Money.of(posteBudget.spent), Money.of(posteBudget.pending), total)
    : null;
  const toValidate = !canApprove && posteGauge?.state === "depasse";
  const optOf = (sid: string): SupplierOpts =>
    opts[sid] ?? { date: sup.get(sid)?.delivery ?? "", comment: "", showComment: false };
  const setOpt = (sid: string, patch: Partial<SupplierOpts>) =>
    setOpts((o) => ({ ...o, [sid]: { ...optOf(sid), ...patch } }));
  const { advice, faster } = useConseils(groups, suppliers, opts);
  const moveFaster = (m: (typeof faster)[number]) => {
    const l = cart.find((x) => x.itemId === m.itemId && x.supplierId === m.from);
    const it = byId.get(m.itemId);
    if (l && it) setLine(m.itemId, m.to, amountAt(it, m.from, m.to, l.amount));
  };
  const badDate = groups.find((g) => {
    const d = optOf(g.s.id).date;
    return (
      !d ||
      !isDeliverable(d, today, time, {
        deliveryDays: g.s.deliveryDays,
        cutoff: g.s.cutoff,
        leadTimeDays: g.s.leadTimeDays,
      })
    );
  });
  const below = groups.filter((g) => g.fst && !g.fst.ok);
  const { s, pending, submit, kept, addedMeanwhile, francoAsk, setFrancoAsk } = useEnvoiPanier({
    establishmentId,
    cart,
    setCart,
    byId,
    groups,
    below,
    optOf,
    email,
    poste,
    onParti: () => setPosteChoice(null),
  });
  const supplierCounts = useMemo(
    () =>
      new Map(suppliers.map((x) => [x.id, items.filter((i) => i.offers.some((o) => o.supplierId === x.id)).length])),
    [suppliers, items],
  );

  if (s.status === "success" && s.results.length) return <CartDone s={s} kept={kept} addedMeanwhile={addedMeanwhile} />;

  const lostNotice = (
    <LostCartLines
      lines={lost
        .filter((l) => !cartById.has(l.itemId))
        .map((l) => {
          const it = byId.get(l.itemId);
          return {
            name: it?.name ?? null,
            supplier: sup.get(l.supplierId)?.name ?? null,
            elsewhere: !!it?.offers.length,
          };
        })}
      onSeen={() => {
        setLost([]);
        void push(); // le panier partagé les oublie aussi, sinon l'annonce reviendrait à chaque ouverture
      }}
    />
  );

  const cartNotices = (
    <>
      {lostNotice}
      <RepackedCartLines
        lines={repacked.filter((l) => cartById.has(l.itemId))}
        onSeen={() => {
          setRepacked([]);
          void push(); // le panier partagé garde le nouveau colis, sinon l'annonce reviendrait à chaque ouverture
        }}
      />
    </>
  );

  if (open)
    return (
      <PanierOuvert
        {...{ cartNotices, groups, optOf, moveFaster }}
        onClose={() => setOpen(false)}
        carte={{ items, cart, byId, sup, advice, faster, today, time, canManage, setLine, setOpt }}
        recap={{
          fees,
          total,
          poste,
          setPosteChoice,
          posteBudget,
          canManage,
          offline,
          s,
          badDate,
          email,
          setEmail,
          below,
          pending,
          submit,
          toValidate,
          francoAsk,
          setFrancoAsk,
        }}
      />
    );

  return (
    <div className="pb-28 lg:pb-8" data-catalog>
      {/* Lecteur d'écran : le panier change plus bas dans la page, sans rien annoncer. */}
      <p role="status" className="sr-only" data-cart-said>
        {cart.length ? `Panier : ${pluriel(cart.length, "produit")}, ${formatEUR(total)} hors taxes` : ""}
      </p>
      {/* Lecture seule : ni onglet ni colonne « Panier », la personne n'y mettrait rien (tour 130). */}
      {canManage && <OngletsCommande nombre={cart.length} onPanier={() => setOpen(true)} />}
      {cartNotices}

      <div
        className={
          canManage
            ? "lg:grid lg:grid-cols-[minmax(0,1fr)_300px] lg:gap-6 xl:grid-cols-[minmax(0,1fr)_340px]"
            : undefined
        }
      >
        {/* Audit Achats 23/12 : la colonne des produits est un conteneur ; sur iPad, panier ouvert à droite, elle ne fait
            que ~500 px et la ligne produit passait en colonnes trop tôt (nom écrasé, un mot par ligne). */}
        <div className="@container min-w-0">
          <CatalogToolbar liste={liste} view={view} setView={setView} onSuppliers={() => setDrawer(true)} />

          <p ref={top} className="mb-1 scroll-mt-48 text-xs text-accent sm:mb-3 sm:text-meta">
            {shown.length} produit{shown.length > 1 ? "s" : ""}
            {pages > 1 && !showAll ? ` · page ${current} sur ${pages}` : ""}
          </p>
          {closeTo && (
            <p role="status" className="mb-3 text-sm text-warning" data-close-names>
              {closeNote(closeTo)}
            </p>
          )}
          {!shown.length && (
            <p className="py-10 text-center text-sm text-muted">
              {favOnly
                ? "Aucun favori : touchez le cœur d'un produit pour le retrouver ici."
                : "Aucun produit ne correspond."}
            </p>
          )}
          <Rayons {...{ sections, cartById, favSet, onlySup, view, canManage, sup, act }} />

          <CatalogPages liste={liste} />
          {!favOnly && !onlySup.length && <UnpricedItems items={unpriced} q={liste.q} />}
          {shown.length > 0 && (
            <p className="mt-2 text-xs text-muted">
              <Link href="/produits/credits" className="hover:underline">
                Photos des produits : Wikimedia Commons, auteurs et licences
              </Link>
            </p>
          )}
        </div>

        {canManage && (
          <CartAside {...{ cart, groups, fees, total, posteBudget, offline }} onOpen={() => setOpen(true)} />
        )}
      </div>

      <CartBanner {...{ cart, groups, total, offline, posteGauge, poste, sharedBy }} onOpen={() => setOpen(true)} />

      {drawer && (
        <SupplierDrawer
          suppliers={suppliers}
          counts={supplierCounts}
          selected={onlySup}
          matching={(ids) =>
            items.filter((it) => !ids.length || it.offers.some((o) => ids.includes(o.supplierId))).length
          }
          onClose={() => setDrawer(false)}
          onApply={(ids) => {
            setOnlySup(ids);
            setDrawer(false);
          }}
        />
      )}
    </div>
  );
}
