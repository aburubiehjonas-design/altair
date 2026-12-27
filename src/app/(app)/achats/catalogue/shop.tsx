"use client";

import { pluriel } from "@/lib/format/pluriel";

import { LienIci } from "@/components/ui/lien-ici";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useChanged } from "@/lib/react/use-changed";
import { parseStringList, useStored, writeStored } from "@/lib/react/use-stored";

import { ArrowLeft } from "lucide-react";

import { isDeliverable } from "@/lib/purchasing/order-day";
import { closeNote } from "@/lib/purchasing/product-search";

import { D, Money, formatEUR } from "@/lib/finance";

import { Button } from "@/components/ui/primitives";
import { LostCartLines } from "@/components/purchasing/lost-cart-lines";
import { RepackedCartLines } from "@/components/purchasing/repacked-cart-lines";

import { askConfirm } from "@/components/ui/confirm-dialog";
import { orderDoubt } from "@/lib/purchasing/typing-doubts";

import { submitCartAction, type CartState } from "./actions";
import { type PosteBudgetView } from "@/components/purchasing/budget-bar";
import { budgetGauge, guessCostCenter, type CostCenter } from "@/lib/purchasing/cost-centers";

import { avecDelai, sansCoupure } from "@/lib/web/coupure-reseau";
import { useEnvoiGarde } from "@/lib/react/use-envoi-garde";
import { amountAt, fromUnits, packOf, proposedFor } from "@/lib/purchasing/cart-packs";

import {
  type CartLine,
  type CatalogItem,
  type RowActions,
  type Supplier,
  type SupplierOpts,
  extraLabel,
} from "./commun";
import { CatalogPages, CatalogToolbar } from "./barre-produits";
import { ShopRow } from "./ligne-produit";
import { useListeProduits } from "./liste-produits";
import { CartAside, CartBanner } from "./panier-apercu";
import { CartSupplierCard } from "./panier-fournisseur";
import { useConseils, useGroupes } from "./panier-groupes";
import { usePanierPartage } from "./panier-partage";
import { CartSummary } from "./panier-recap";
import { CartDone } from "./panier-valide";
import { type UnpricedItem, UnpricedItems } from "./sans-prix";
import { SupplierDrawer } from "./volet-fournisseurs";
export type { ShopItem } from "./commun";

/** L'envoi rend la main passé ce délai ; `submissionId` empêche une seconde commande si le premier était passé. */
const SUBMIT_WAIT_MS = 45_000;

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
}: {
  establishmentId: string;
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
  // Identifiant d'envoi du panier (ACH100-05) : le même tant que l'envoi n'a pas réussi, pour qu'un renvoi après une coupure
  // réseau ne crée pas une seconde commande ; un nouveau après chaque panier parti.
  const submission = useRef<string | null>(null);
  // Contenu du panier modifié : c'est un autre envoi (le précédent, s'il est parti, n'est pas celui-ci). Le contenu, pas l'objet :
  // la relecture du panier partagé redonne les mêmes lignes dans un nouveau tableau.
  const cartKey = cart
    .map((l) => `${l.itemId}:${l.supplierId}:${l.amount}`)
    .sort()
    .join("|");
  useEffect(() => {
    submission.current = null;
  }, [cartKey]);
  const [s, action, pending] = useEnvoiGarde<CartState>(
    sansCoupure((p: CartState, f: FormData) => avecDelai(submitCartAction(p, f), SUBMIT_WAIT_MS)),
    {
      status: "idle",
      message: null,
      results: [],
    },
  );

  const favsRaw = useStored(favKey);
  const favs = useMemo(() => parseStringList(favsRaw), [favsRaw]);
  const toggleFav = (id: string) =>
    writeStored(favKey, JSON.stringify(favs.includes(id) ? favs.filter((x) => x !== id) : [...favs, id]));
  // Franco (v0.296) : les commandes sous le minimum restent dans le panier, en attente, après l'envoi des autres.
  // Lignes laissées dans le panier après l'envoi (franco non atteint), remises dans le panier une fois l'envoi réussi.
  const [keepLines, setKeepLines] = useState<CartLine[]>([]);
  const [kept, setKept] = useState<string[]>([]);
  const [francoAsk, setFrancoAsk] = useState(false);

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

  const liste = useListeProduits({ items, families, familyImages, favs });
  const { closeTo, favOnly, onlySup, setOnlySup, favSet, shown, sections, showAll, pages, current, top } = liste;

  const groups = useGroupes(cart, byId, sup);
  // Frais de livraison compris, comme sur les bons et dans le budget : sans eux, un panier annoncé sous le budget partait
  // « à valider ».
  const fees = Money.sum(groups.map((g) => g.fee));
  const total = Money.sum(groups.map((g) => g.ht)).add(fees);
  // Poste (v0.401) : deviné tout seul d'après les produits du panier (boissons → bar, entretien → entretien…), modifiable d'un geste.
  const [posteChoice, setPosteChoice] = useState<CostCenter | null>(null);
  // Panier parti : le prochain envoi est un nouveau panier (nouvel identifiant), remis à zéro hors rendu.
  useEffect(() => {
    if (s.status === "success") submission.current = null;
  }, [s]);
  if (useChanged(s) && s.status === "success") {
    setCart(keepLines);
    setPosteChoice(null);
  }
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
  const submit = async (send: boolean, onlyFranco = false) => {
    const skip = new Set(onlyFranco ? below.map((g) => g.s.id) : []);
    const lines = cart.filter((l) => !skip.has(l.supplierId));
    if (send) {
      const doubt = orderDoubt(
        lines.flatMap((l) => {
          const it = byId.get(l.itemId);
          if (!it) return [];
          const { size, label } = packOf(it, l.supplierId);
          const usual = it.usual ? fromUnits(it, l.supplierId, it.usual.quantity) : null;
          return [{ name: it.name, unit: size ? (label ?? "Colis") : it.unit, amount: l.amount, usual }];
        }),
      );
      if (doubt && !(await askConfirm({ message: doubt, confirmLabel: "Oui, commander", danger: false }))) return;
    }
    setKeepLines(cart.filter((l) => skip.has(l.supplierId)));
    setKept(below.filter((g) => skip.has(g.s.id)).map((g) => g.s.name));
    setFrancoAsk(false);
    const fd = new FormData();
    const supplierOpts = Object.fromEntries(
      groups
        .filter((g) => !skip.has(g.s.id))
        .map((g) => {
          const o = optOf(g.s.id);
          return [g.s.id, { expectedDate: o.date || null, comment: o.comment.trim() || null }];
        }),
    );
    fd.set(
      "payload",
      JSON.stringify({
        establishmentId,
        lines,
        send,
        email,
        costCenter: poste,
        suppliers: supplierOpts,
        submissionId: (submission.current ??= newSubmissionId()),
      }),
    );
    action(fd);
  };
  const supplierCounts = useMemo(
    () =>
      new Map(suppliers.map((x) => [x.id, items.filter((i) => i.offers.some((o) => o.supplierId === x.id)).length])),
    [suppliers, items],
  );

  if (s.status === "success" && s.results.length) return <CartDone s={s} kept={kept} />;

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
      <div className="pb-32 lg:pb-10" role="region" aria-label="Mon panier" data-cart data-back-closes>
        <div className="mb-4 flex items-center gap-2" data-cart-header>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Revenir aux produits"
            data-dialog-close
            className="-ml-1 grid h-10 w-10 shrink-0 place-items-center rounded-full hover:bg-surface-2 touch-manipulation"
          >
            <ArrowLeft className="h-6 w-6" />
          </button>
          <h1 className="text-h2 font-bold leading-tight tracking-tight">Mon panier</h1>
        </div>
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-6">
          <div className="min-w-0 space-y-4 sm:space-y-5">
            {cartNotices}
            {!groups.length && (
              <p className="rounded-2xl border border-dashed border-border bg-surface py-10 text-center text-sm text-muted">
                Le panier est vide.
              </p>
            )}
            {faster.length > 0 && (
              <div
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-accent/30 bg-accent/5 p-3 text-sm"
                data-cart-urgent
              >
                <span>
                  Urgent ? {faster.length} produit{faster.length > 1 ? "s" : ""} peu{faster.length > 1 ? "vent" : "t"}{" "}
                  arriver plus vite chez un autre fournisseur (
                  {extraLabel(faster.reduce((t, m) => t.plus(m.extraHt), new D(0)))}).
                </span>
                <Button type="button" variant="secondary" onClick={() => faster.forEach(moveFaster)}>
                  Tout passer au plus rapide
                </Button>
              </div>
            )}
            {groups.map((g) => (
              <CartSupplierCard
                key={g.s.id}
                g={g}
                o={optOf(g.s.id)}
                {...{ items, cart, byId, sup, advice, faster, today, time, canManage, setLine, setOpt, moveFaster }}
              />
            ))}
          </div>
          <CartSummary
            {...{
              groups,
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
            }}
            {...{ below, pending, submit, toValidate, francoAsk, setFrancoAsk }}
            onClose={() => setOpen(false)}
          />
        </div>
      </div>
    );

  return (
    <div className="pb-28 lg:pb-8" data-catalog>
      {/* Lecteur d'écran : le panier change plus bas dans la page, sans rien annoncer. */}
      <p role="status" className="sr-only" data-cart-said>
        {cart.length ? `Panier : ${pluriel(cart.length, "produit")}, ${formatEUR(total)} hors taxes` : ""}
      </p>
      {/* Lecture seule : ni onglet ni colonne « Panier », la personne n'y mettrait rien (tour 130). */}
      {canManage && (
        <nav
          aria-label="Commande"
          className="-mx-1 mb-3 flex gap-1 overflow-x-auto border-b border-border lg:hidden"
          data-order-tabs
        >
          <span
            aria-current="page"
            className="-mb-px flex h-11 shrink-0 items-center border-b-2 border-accent px-3 text-base font-semibold sm:h-12 sm:text-lead"
          >
            Commander
          </span>
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="-mb-px flex h-11 shrink-0 items-center gap-2 border-b-2 border-transparent px-3 text-base font-medium sm:h-12 sm:text-lead text-muted hover:text-fg touch-manipulation"
          >
            Panier{cart.length > 0 && <span className="num text-sm">{cart.length}</span>}
          </button>
          <LienIci
            href="/achats/receptions"
            className="-mb-px flex h-11 shrink-0 items-center border-b-2 border-transparent px-3 text-base font-medium sm:h-12 sm:text-lead text-muted hover:text-fg touch-manipulation"
          >
            Réception
          </LienIci>
        </nav>
      )}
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

/** Identifiant d'envoi (ACH100-05) : crypto.randomUUID n'existe qu'en contexte sécurisé, d'où le repli sur getRandomValues. */
function newSubmissionId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
