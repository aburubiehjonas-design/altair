"use client";
import { HolidayDelivery } from "../commandes/holiday-delivery";
import { pluriel } from "@/lib/format/pluriel";
import { trouve } from "@/lib/format/sans-accent";
import { unitCount } from "@/lib/format/quantite";
import { DialogKeyboard } from "@/components/ui/dialog-keyboard";
import { searchRank } from "@/lib/purchasing/product-search";
import Link from "next/link";
import { memo, startTransition, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useChanged } from "@/lib/react/use-changed";
import { parseStringList, useStored, writeStored } from "@/lib/react/use-stored";
import { estUnRetour } from "@/lib/web/retour-arriere";
import { useRetrouve } from "@/lib/web/retrouve";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Heart,
  LayoutGrid,
  List,
  Minus,
  Phone,
  Plus,
  Search,
  ShoppingCart,
  Sparkles,
  Store,
  TriangleAlert,
  Truck,
  X,
} from "lucide-react";
import { showAllClass } from "@/components/ui/pager";
import {
  WEEKDAYS,
  deliveryCalendar,
  isDeliverable,
  isoWeekdayOf,
  orderForDeliveryLabel,
} from "@/lib/purchasing/order-day";
import { familyIcon, productIllustration } from "@/lib/purchasing/product-images";
import { D, Money, deliveryFee, formatEUR, formatUnitPrice } from "@/lib/finance";
import { minutesBeforeCutoff, cutoffLabel } from "@/lib/purchasing/order-progress";
import { francoAmount, francoLabel, francoStatus } from "@/lib/purchasing/franco";
import { fasterAdvice, minimumAdvice, type SpeedSupplier } from "@/lib/purchasing/best-supplier";
import type { CatalogItem as FullItem, CatalogOffer, CatalogSupplier } from "@/lib/services/purchasing/order-catalog";

/** Ce que la page envoie au téléphone (v0.257) : seulement les champs affichés, pour alléger la page de ~900 produits. */
export type ShopOffer = Pick<CatalogOffer, "supplierId" | "unitPriceHt" | "normalized" | "packSize" | "packLabel">;
export type ShopItem = Pick<
  FullItem,
  | "itemId"
  | "name"
  | "family"
  | "unit"
  | "netQuantity"
  | "netUnit"
  | "image"
  | "packLabel"
  | "packSize"
  | "suggested"
  | "suggestedFrom"
  | "usual"
  | "dishes"
  | "baseLabel"
  | "cheapest"
> & { offers: ShopOffer[] };
type CatalogItem = ShopItem;
import { MinimumBar } from "@/components/purchasing/minimum-bar";
import { SupplierAvatar } from "@/components/purchasing/supplier-avatar";
import { ProductThumb } from "@/components/purchasing/module-header";
import { Alert, Badge, Button } from "@/components/ui/primitives";
import { LostCartLines } from "@/components/purchasing/lost-cart-lines";
import { RepackedCartLines } from "@/components/purchasing/repacked-cart-lines";
import type { SharedCartLine } from "@/lib/services/purchasing/purchase-cart";
import { askConfirm } from "@/components/ui/confirm-dialog";
import { orderDoubt } from "@/lib/purchasing/typing-doubts";
import { cn } from "@/components/ui/cn";
import { loadSharedCartAction, saveSharedCartAction, submitCartAction, type CartState } from "./actions";
import { BudgetBar, type PosteBudgetView } from "@/components/purchasing/budget-bar";
import {
  COST_CENTERS,
  COST_CENTER_LABELS,
  budgetGauge,
  guessCostCenter,
  type CostCenter,
} from "@/lib/purchasing/cost-centers";
import { logged } from "@/lib/fallback";
import { noteEarlyGesture, replayEarlyGestures, type EarlyGestures } from "@/lib/purchasing/cart-early-gestures";
import { avecDelai, enFond, sansCoupure } from "@/lib/web/coupure-reseau";
import { useEnvoiGarde } from "@/lib/react/use-envoi-garde";
import { amountAt, fromUnits, packKey, packOf, proposedFor, qtyOf, repack } from "@/lib/purchasing/cart-packs";
import { mergeCarts, sameCart } from "@/lib/purchasing/cart-sync";
import { CartQuantity } from "@/components/purchasing/cart-quantity";

type Supplier = CatalogSupplier & { logo: number | null; noCustomerRef?: boolean };
/**
 * Wi-Fi affiché sans Internet : l'appel reste en suspens plusieurs minutes. Passé ce délai, le panier reste sur l'appareil
 * (« sans réseau ») et l'envoi rend la main ; `submissionId` empêche une seconde commande si le premier était passé.
 */
const SYNC_WAIT_MS = 12_000;
const SUBMIT_WAIT_MS = 45_000;
type CartLine = SharedCartLine;

/** Frais de livraison du bon, comme le serveur les ajoutera ; règle illisible : rien n'est annoncé, le serveur tranche. */
const feeOf = (s: Supplier, ht: Money) => {
  try {
    return deliveryFee(s.fee, ht);
  } catch {
    return Money.zero();
  }
};

const dayLabel = (iso: string | null) =>
  iso
    ? new Date(`${iso}T12:00:00Z`).toLocaleDateString("fr-FR", {
        weekday: "short",
        day: "2-digit",
        month: "2-digit",
        timeZone: "UTC",
      })
    : "date inconnue";
const step = (v: string, by: number) => {
  const n = new D(v || "0").plus(by);
  return n.lte(0) ? "0" : n.toString();
};
const lineHt = (it: CatalogItem, supplierId: string, amount: string) => {
  const o = it.offers.find((x) => x.supplierId === supplierId);
  return o ? Money.of(qtyOf(it, supplierId, amount).times(o.unitPriceHt)).round() : null;
};
/** « Proposé : 2 colis de 12 » : la quantité et le colis que le bouton + ajoutera vraiment. */
const proposedLabel = (it: CatalogItem, supplierId: string) => {
  const { size, label } = packOf(it, supplierId);
  return size
    ? `${unitCount(proposedFor(it, supplierId), label ?? "Colis")} de ${unitCount(size, it.unit)}`
    : unitCount(proposedFor(it, supplierId), it.unit);
};
/** Produits par page (v0.257, demande du porteur) : 906 lignes d'un bloc rendaient le téléphone lent à chaque ajout. */
const PAGE = 50;
/** Produits du tout premier dessin de la page (v0.677). */
const FIRST = 12;
const packPrice = (size: string, unitPrice: string) => formatEUR(Money.of(new D(unitPrice).times(size)).round());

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
  suppliers: Supplier[];
}) {
  const items = useMemo(() => JSON.parse(itemsJson) as CatalogItem[], [itemsJson]);
  const storeKey = `altair.panier.${establishmentId}`;
  const sup = useMemo(() => new Map(suppliers.map((s) => [s.id, s])), [suppliers]);
  const byId = useMemo(() => new Map(items.map((i) => [i.itemId, i])), [items]);
  const [cart, setCart] = useState<CartLine[]>([]);
  const cartRef = useRef<CartLine[]>([]);
  useEffect(() => {
    cartRef.current = cart;
  }, [cart]);
  const [loaded, setLoaded] = useState(false);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useRetrouve<string>("famille", "tout");
  const [favOnly, setFavOnly] = useRetrouve("favoris", false);
  const [open, setOpen] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [onlySup, setOnlySup] = useState<string[]>([]);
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

  // Panier partagé (lot 2, A-16) et hors ligne (A-17) : le panier de l'établissement vit sur le serveur, une copie reste sur
  // l'appareil. Sans réseau, les gestes s'enregistrent sur l'appareil et partent au retour du réseau (« en attente d'envoi »).
  const sync = useRef({
    version: 0,
    dirty: false,
    fromServer: false,
    timer: 0 as unknown as ReturnType<typeof setTimeout>,
    /** Produits du dernier panier connu du serveur (audit ChatGPT OPS-09) : sert à reconnaître un retrait local. */
    base: new Set<string>(),
    /** Dernier panier commun avec le serveur : une ligne restée telle quelle suit ce que l'autre appareil en a fait. */
    seen: [] as CartLine[],
  });
  // Gestes faits avant la fin du chargement du panier partagé : rejoués sur le panier reçu (sinon le premier ajout se perdait).
  const early = useRef<{ done: boolean; gestures: EarlyGestures }>({ done: false, gestures: new Map() });
  const [offline, setOffline] = useState(false);
  const [sharedBy, setSharedBy] = useState<string | null>(null);
  const sellable = useCallback(
    (l: CartLine) => !!byId.get(l.itemId)?.offers.some((o) => o.supplierId === l.supplierId),
    [byId],
  );
  /** Lignes que le catalogue sait commander, ramenées au colis d'aujourd'hui. */
  const valid = useCallback(
    (lines: CartLine[]) =>
      lines.filter(sellable).map((l) => {
        const it = byId.get(l.itemId)!;
        return {
          ...l,
          amount: repack(it, l.supplierId, l.amount, l.pack).amount,
          pack: packKey(it.unit, packOf(it, l.supplierId).size),
        };
      }),
    [byId, sellable],
  );
  /** Lignes que le catalogue ne sait plus commander, annoncées jusqu'à « J'ai vu ». */
  const [lost, setLost] = useState<CartLine[]>([]);
  /** Lignes dont le colis a changé depuis leur ajout, annoncées jusqu'à « J'ai vu ». */
  const [repacked, setRepacked] = useState<{ itemId: string; name: string; was: string; now: string }[]>([]);
  const noteLost = useCallback(
    (lines: CartLine[]) => {
      setLost(lines.filter((l) => !sellable(l)));
      setRepacked(
        lines.filter(sellable).flatMap((l) => {
          const it = byId.get(l.itemId)!;
          const { amount, was } = repack(it, l.supplierId, l.amount, l.pack);
          if (!was) return [];
          const now = packOf(it, l.supplierId);
          const text = (n: string, size: string | null, label: string | null, unit: string) =>
            size && !new D(size).eq(1)
              ? `${unitCount(n, label ?? "colis")} de ${unitCount(size, unit)}`
              : unitCount(n, unit);
          return [
            {
              itemId: l.itemId,
              name: it.name,
              was: text(was.amount, was.size, null, was.unit),
              now: text(amount, now.size, now.label, it.unit),
            },
          ];
        }),
      );
    },
    [byId, sellable],
  );
  const applyServer = useCallback(
    (c: { lines: CartLine[]; version: number; updatedBy: string | null }) => {
      sync.current.version = c.version;
      sync.current.dirty = false;
      sync.current.fromServer = true;
      sync.current.base = new Set(c.lines.map((l) => l.itemId));
      sync.current.seen = valid(c.lines);
      setCart(sync.current.seen);
      noteLost(c.lines);
      setSharedBy(c.updatedBy);
    },
    [valid, noteLost],
  );
  /** Copie de l'appareil : toujours le panier affiché, jamais celui d'un envoi parti avant le dernier geste. */
  const keepLocal = useCallback(() => {
    try {
      localStorage.setItem(
        storeKey,
        JSON.stringify({
          lines: cartRef.current,
          version: sync.current.version,
          dirty: sync.current.dirty,
          base: [...sync.current.base],
          seen: sync.current.seen,
        }),
      );
    } catch {
      /* stockage plein ou indisponible : le panier reste à l'écran et sur le serveur */
    }
  }, [storeKey]);
  const push = useCallback(async () => {
    const save = (lines: CartLine[], baseVersion: number, f: boolean) => {
      // Reçu par le serveur même si la réponse se perd : retiré ensuite ici, un produit ne doit pas revenir (OPS-09).
      for (const l of lines) sync.current.base.add(l.itemId);
      return enFond(() => saveSharedCartAction({ establishmentId, lines, baseVersion, force: f }), SYNC_WAIT_MS).catch(
        () => null,
      );
    };
    const accepted = (sent: CartLine[], version: number) => {
      sync.current.version = version;
      // Un geste fait pendant l'envoi reste à envoyer.
      sync.current.dirty = !sameCart(cartRef.current, sent);
      sync.current.base = new Set([...sent, ...cartRef.current].map((l) => l.itemId));
      sync.current.seen = sent;
      keepLocal();
    };
    const sent = cartRef.current;
    const r = await save(sent, sync.current.version, false);
    setOffline(!r);
    if (!r) return;
    if (r.saved) return accepted(sent, r.cart.version);
    // Un autre appareil a changé le panier : ses lignes et les nôtres (celles de l'écran, gestes récents compris).
    const merged = valid(mergeCarts(r.cart.lines, cartRef.current, sync.current.base, sync.current.seen));
    sync.current.version = r.cart.version;
    sync.current.fromServer = true;
    cartRef.current = merged;
    setCart(merged);
    setSharedBy(r.cart.updatedBy);
    const again = await save(merged, r.cart.version, true);
    if (again?.saved) accepted(merged, again.cart.version);
    else setOffline(true);
  }, [establishmentId, valid, keepLocal]);
  useEffect(() => {
    // Lecture seule : aucun panier. Demander celui du restaurant est refusé et sortait de la page (audit 360°, C11-074).
    if (!canManage) return;
    let alive = true;
    early.current = { done: false, gestures: new Map() };
    let local: { lines: CartLine[]; version: number; dirty: boolean; base?: string[]; seen?: CartLine[] } = {
      lines: [],
      version: 0,
      dirty: false,
    };
    try {
      const raw = JSON.parse(localStorage.getItem(storeKey) ?? "[]") as CartLine[] | typeof local;
      local = Array.isArray(raw) ? { lines: raw, version: 0, dirty: raw.length > 0 } : raw;
    } catch {
      /* panier illisible : vide */
    }
    sync.current.version = local.version;
    sync.current.dirty = local.dirty;
    sync.current.base = new Set(local.base ?? []);
    sync.current.seen = local.seen ?? [];
    sync.current.fromServer = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- panier relu depuis l'appareil puis fusionné avec le serveur (synchronisation hors ligne)
    setCart(valid(local.lines));
    noteLost(local.lines);
    void (async () => {
      const server = await enFond(() => loadSharedCartAction(establishmentId), SYNC_WAIT_MS).catch(
        logged("shop", null),
      );
      if (!alive) return;
      let lines = valid(local.lines);
      if (!server) setOffline(true);
      else if (!local.dirty || (server.version > local.version && !local.lines.length)) {
        applyServer(server);
        lines = valid(server.lines);
      }
      // « Comme d'habitude » (A-15) : ?habitude=<fournisseur> ajoute sa commande habituelle au panier, prête à relire.
      const habit = new URLSearchParams(window.location.search).get("habitude");
      if (habit) {
        const add = items
          .filter((it) => it.usual?.supplierId === habit && !lines.some((l) => l.itemId === it.itemId))
          .map((it) => ({ itemId: it.itemId, supplierId: habit, amount: fromUnits(it, habit, it.usual!.quantity) }));
        if (add.length) {
          lines = valid([...lines, ...add]);
          sync.current.fromServer = false;
          setCart(lines);
        }
        const u = new URL(window.location.href);
        u.searchParams.delete("habitude");
        window.history.replaceState(null, "", u);
        setOpen(true);
      }
      const gestures = early.current.gestures;
      early.current = { done: true, gestures: new Map() };
      if (gestures.size) {
        lines = valid(replayEarlyGestures(lines, gestures));
        sync.current.fromServer = false; // panier changé ici : il part au serveur
        setCart(lines);
      }
      if (server && local.dirty && !habit) {
        cartRef.current = lines;
        setCart(lines);
        // Sans forcer : si un autre appareil a rempli le panier entre-temps, les deux paniers sont réunis (avant, celui-ci
        // écrasait l'autre à l'ouverture de l'appli).
        void push();
      }
      setLoaded(true);
    })();
    return () => {
      alive = false;
    };
  }, [canManage, storeKey, establishmentId, valid, noteLost, applyServer, push, items]);
  useEffect(() => {
    if (!loaded) return;
    const fromServer = sync.current.fromServer;
    sync.current.fromServer = false;
    if (!fromServer) sync.current.dirty = true;
    keepLocal();
    if (fromServer) return;
    clearTimeout(sync.current.timer);
    sync.current.timer = setTimeout(() => void push(), 800);
  }, [cart, loaded, keepLocal, push]);
  // Retour du réseau, retour sur l'onglet, et toutes les 20 s : on envoie ce qui attend, ou on reprend le panier de l'autre appareil.
  useEffect(() => {
    if (!loaded) return;
    const refresh = async () => {
      if (document.visibilityState !== "visible") return;
      if (sync.current.dirty) {
        await push();
        return;
      }
      const server = await enFond(() => loadSharedCartAction(establishmentId), SYNC_WAIT_MS).catch(
        logged("shop", null),
      );
      if (!server) {
        setOffline(true);
        return;
      }
      setOffline(false);
      if (server.version !== sync.current.version && !sync.current.dirty) applyServer(server);
    };
    const t = setInterval(refresh, 20_000);
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(t);
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [loaded, establishmentId, push, applyServer]);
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
  const setLine = (itemId: string, supplierId: string, amount: string) => {
    if (!early.current.done) noteEarlyGesture(early.current.gestures, itemId, supplierId, amount);
    setCart((c) => {
      const rest = c.filter((l) => l.itemId !== itemId);
      const it = byId.get(itemId);
      const pack = it && packKey(it.unit, packOf(it, supplierId).size);
      return new D(amount || "0").gt(0) ? [...rest, { itemId, supplierId, amount, pack }] : rest;
    });
  };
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

  // Rapidité (v0.257) : la recherche ne bloque plus la frappe, la liste filtrée n'est recalculée que si un filtre change
  // (plus à chaque « + »), et seuls les premiers produits sont dessinés, la suite arrive en faisant défiler.
  const dq = useDeferredValue(q);
  const favSet = useMemo(() => new Set(favs), [favs]);
  // Recherche au fil de la frappe (v0.420) : seuls les produits dont un mot commence par la saisie restent, le nom qui commence par elle d'abord.
  const base = useMemo(() => {
    const t = dq.trim();
    const kept = items
      .map((it) => ({ it, r: t ? searchRank(it.name, it.family, t) : 0 }))
      .filter(
        ({ it, r }) =>
          r !== null &&
          (!onlySup.length || it.offers.some((o) => onlySup.includes(o.supplierId))) &&
          (!favOnly || favSet.has(it.itemId)),
      );
    if (t) kept.sort((a, b) => a.r! - b.r!);
    return kept.map((k) => k.it);
  }, [items, onlySup, dq, favOnly, favSet]);
  // Catégorie touchée (v0.666) : la pastille change tout de suite, la liste suit juste après sans bloquer le doigt.
  const df = useDeferredValue(filter);
  const shown = useMemo(
    () =>
      base.filter((it) => {
        if (df === "proposes") return !!it.suggested;
        if (df === "carte") return it.dishes.length > 0;
        if (df !== "tout") return it.family === df;
        return true;
      }),
    [base, df],
  );

  const chips = useMemo<{ key: string; label: string; count?: number; image?: string }[]>(() => {
    const perFamily = new Map<string, number>();
    for (const i of base) if (i.family) perFamily.set(i.family, (perFamily.get(i.family) ?? 0) + 1);
    return [
      { key: "tout", label: "Tous", count: base.length },
      ...(items.some((i) => i.suggested)
        ? [{ key: "proposes", label: "Proposés", count: base.filter((i) => i.suggested).length }]
        : []),
      ...(items.some((i) => i.dishes.length)
        ? [{ key: "carte", label: "Sur la carte", count: base.filter((i) => i.dishes.length).length }]
        : []),
      ...families.map((f) => ({
        key: f,
        label: f,
        image: familyImages?.[f] ?? familyIcon(f),
        count: perFamily.get(f) ?? 0,
      })),
    ];
  }, [base, items, families, familyImages]);
  // Pages de 50 produits (demande du porteur, 07/12) : catégorie choisie, puis Précédent · n / N · Suivant.
  const [page, setPage] = useRetrouve("page", 1);
  // « Tout afficher » (v0.315, demande du porteur du 10/12/2026) : tous les produits de la catégorie choisie d'un coup.
  const [showAll, setShowAll] = useRetrouve("tout", false);
  // « Tout afficher » par morceaux (v0.666) : les 50 premiers produits tout de suite, puis 150 de plus à chaque image, en
  // arrière-plan (transition) : 900 produits d'un coup bloquaient un téléphone lent ~1,4 s sans rien afficher.
  const [drawn, setDrawn] = useState(() => (estUnRetour() ? Infinity : PAGE));
  // Ouverture de Commander (v0.677) : le premier dessin ne fait que les 12 premiers produits (l'écran d'un téléphone en montre
  // 5), la suite de la page arrive juste après, en arrière-plan. Avant : 50 lignes créées et mises en page avant le premier
  // affichage, ~0,3 s de plus qu'une autre page sur un téléphone lent.
  // Au retour en arrière, toute la page tout de suite : avec 12 lignes seulement, le navigateur ne pouvait pas rendre la place.
  const [opened, setOpened] = useState(estUnRetour);
  useEffect(() => startTransition(() => setOpened(true)), []);
  if (useChanged(`${showAll}|${dq}|${df}|${onlySup}|${favOnly}`)) setDrawn(PAGE);
  useEffect(() => {
    if (!showAll || drawn >= shown.length) return;
    const id = requestAnimationFrame(() => startTransition(() => setDrawn((d) => d + 150)));
    return () => cancelAnimationFrame(id);
  }, [showAll, drawn, shown.length]);
  // Nouvelle recherche ou nouveau filtre : retour à la page 1.
  if (useChanged(`${dq}|${df}|${onlySup}|${favOnly}`)) setPage(1);
  const pages = Math.max(1, Math.ceil(shown.length / PAGE));
  const current = Math.min(page, pages);
  const top = useRef<HTMLParagraphElement>(null);
  const goPage = (n: number) => {
    setPage(n);
    requestAnimationFrame(() => top.current?.scrollIntoView({ block: "start" }));
  };
  const sections = useMemo(() => {
    // Sections dans l'ordre des catégories du restaurant (v0.356).
    const rank = (f: string) => {
      const i = families.indexOf(f);
      return i < 0 ? families.length : i;
    };
    const m = new Map<string, CatalogItem[]>();
    for (const it of shown) {
      const k = it.family ?? "Autres produits";
      const l = m.get(k);
      if (l) l.push(it);
      else m.set(k, [it]);
    }
    const all = [...m]
      .map(([family, list]) => ({ family, items: list, total: list.length }))
      .sort(
        (a, b) =>
          (a.family === "Autres produits" ? 1 : 0) - (b.family === "Autres produits" ? 1 : 0) ||
          rank(a.family) - rank(b.family) ||
          a.family.localeCompare(b.family, "fr"),
      );
    let skip = showAll ? 0 : (current - 1) * PAGE,
      left = Math.min(showAll ? drawn : PAGE, opened ? Infinity : FIRST);
    const out: typeof all = [];
    for (const sec of all) {
      if (left <= 0) break;
      if (skip >= sec.items.length) {
        skip -= sec.items.length;
        continue;
      }
      const part = sec.items.slice(skip, skip + left);
      skip = 0;
      left -= part.length;
      out.push({ ...sec, items: part });
    }
    return out;
  }, [shown, current, showAll, drawn, opened, families]);

  const groups = useMemo(() => {
    const m = new Map<string, { line: CartLine; it: CatalogItem; ht: Money }[]>();
    for (const l of cart) {
      const it = byId.get(l.itemId);
      const ht = it ? lineHt(it, l.supplierId, l.amount) : null;
      if (!it || !ht) continue;
      m.set(l.supplierId, [...(m.get(l.supplierId) ?? []), { line: l, it, ht }]);
    }
    // Franco en euros, bouteilles ou litres (v0.429) : compté dans l'unité du fournisseur sur les produits de son panier.
    return [...m]
      .map(([sid, lines]) => {
        const s = sup.get(sid)!;
        const fst = s?.franco
          ? francoStatus(
              s.franco,
              lines.map((x) => ({ item: x.it, stockQty: qtyOf(x.it, sid, x.line.amount), ht: x.ht.toFixed() })),
            )
          : null;
        const ht = Money.sum(lines.map((x) => x.ht));
        return { s, lines, ht, fee: s ? feeOf(s, ht) : Money.zero(), fst };
      })
      .filter((g) => g.s)
      .sort(
        (a, b) => (a.s.delivery ?? "9").localeCompare(b.s.delivery ?? "9") || a.s.name.localeCompare(b.s.name, "fr"),
      );
  }, [cart, byId, sup]);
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
  const advice = useMemo(
    () =>
      minimumAdvice(
        groups.flatMap((g) =>
          g.lines.map((x) => ({
            itemId: x.it.itemId,
            name: x.it.name,
            supplierId: g.s.id,
            amountHt: new D(x.ht.toFixed()),
            alternatives: x.it.offers
              .filter((o) => o.supplierId !== g.s.id)
              .map((o) => ({
                supplierId: o.supplierId,
                // En colis de l'autre fournisseur (même quantité réelle), comme « Déplacer » la mettra au panier.
                amountHt: new D(
                  lineHt(x.it, o.supplierId, amountAt(x.it, g.s.id, o.supplierId, x.line.amount))!.toFixed(),
                ),
              })),
          })),
        ),
        new Map(suppliers.map((x) => [x.id, x.franco?.unit === "eur" ? new D(x.franco.min) : null])),
      ),
    [groups, suppliers],
  );

  const optOf = (sid: string): SupplierOpts =>
    opts[sid] ?? { date: sup.get(sid)?.delivery ?? "", comment: "", showComment: false };
  const setOpt = (sid: string, patch: Partial<SupplierOpts>) =>
    setOpts((o) => ({ ...o, [sid]: { ...optOf(sid), ...patch } }));
  // Plus rapide ailleurs (v0.695, Jonas 20/12) : même produit chez un fournisseur qui livre plus tôt, ou qui part
  // tout de suite quand la commande actuelle attend son franco. Rien ne bouge sans clic ; le surcoût est affiché.
  const faster = useMemo(() => {
    const inCart = new Map(groups.map((g) => [g.s.id, g]));
    const speed = new Map<string, SpeedSupplier>(
      suppliers.map((x) => {
        const g = inCart.get(x.id);
        return [
          x.id,
          {
            delivery: x.delivery,
            chosen: g ? (opts[x.id]?.date ?? x.delivery) || null : null,
            francoReached: g ? (g.fst?.ok ?? true) : !x.franco,
            francoEur: x.franco?.unit === "eur" ? new D(x.franco.min) : null,
            francoOther: !!x.franco && x.franco.unit !== "eur",
          },
        ];
      }),
    );
    return fasterAdvice(
      groups.flatMap((g) =>
        g.lines.map((x) => ({
          itemId: x.it.itemId,
          name: x.it.name,
          supplierId: g.s.id,
          amountHt: new D(x.ht.toFixed()),
          alternatives: x.it.offers
            .filter((o) => o.supplierId !== g.s.id)
            .flatMap((o) => {
              const ht = lineHt(x.it, o.supplierId, amountAt(x.it, g.s.id, o.supplierId, x.line.amount));
              return ht ? [{ supplierId: o.supplierId, amountHt: new D(ht.toFixed()) }] : [];
            }),
        })),
      ),
      speed,
    );
  }, [groups, suppliers, opts]);
  const moveFaster = (m: (typeof faster)[number]) => {
    const l = cart.find((x) => x.itemId === m.itemId && x.supplierId === m.from);
    const it = byId.get(m.itemId);
    if (l && it) setLine(m.itemId, m.to, amountAt(it, m.from, m.to, l.amount));
  };
  const extraLabel = (d: D) =>
    d.gt(0) ? `+${formatEUR(Money.of(d))}` : d.lt(0) ? `−${formatEUR(Money.of(d.abs()))}` : "même prix";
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
          <h2 className="text-h2 font-bold leading-tight tracking-tight">Mon panier</h2>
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
            {groups.map((g) => {
              const progress = g.fst?.progress ?? null;
              const left = minutesBeforeCutoff(time, g.s.cutoff);
              const adv = advice.find((a) => a.supplierId === g.s.id);
              const o = optOf(g.s.id);
              const rhythm = { deliveryDays: g.s.deliveryDays, cutoff: g.s.cutoff, leadTimeDays: g.s.leadTimeDays };
              const cal = deliveryCalendar(today, time, rhythm);
              const possible = cal.filter((c) => c.ok);
              const dateOk = !!o.date && possible.some((c) => c.date === o.date);
              const pairs = orderForDeliveryLabel(rhythm);
              const missing = items.filter(
                (it) =>
                  it.suggested &&
                  (it.cheapest ?? it.offers[0]?.supplierId) === g.s.id &&
                  !g.lines.some(
                    (x) => x.it.itemId === it.itemId && new D(x.line.amount).gte(proposedFor(it, g.s.id)),
                  ) &&
                  !cart.some((l) => l.itemId === it.itemId && l.supplierId !== g.s.id),
              );
              return (
                <section
                  key={g.s.id}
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
                  <p className="mt-2 flex flex-wrap items-center gap-x-2 text-meta text-muted">
                    <Truck className="h-4 w-4" aria-hidden />
                    {g.s.franco ? (
                      <>
                        {francoLabel(g.s.franco)}
                        {g.fst && g.fst.uncounted > 0 && (
                          <>
                            {" "}
                            ({g.fst.uncounted} produit{g.fst.uncounted > 1 ? "s" : ""} sans contenance non compté
                            {g.fst.uncounted > 1 ? "s" : ""})
                          </>
                        )}
                      </>
                    ) : (
                      <>
                        Franco non renseigné
                        {canManage && (
                          <>
                            {" "}
                            ·{" "}
                            <Link href={`/fournisseurs/${g.s.id}`} className="font-medium text-accent hover:underline">
                              le renseigner
                            </Link>
                          </>
                        )}
                      </>
                    )}
                    {g.s.cutoff && (
                      <span className={g.s.cutoffPassed ? "text-warning" : ""}>
                        · commander avant {g.s.cutoff}
                        {left !== null && left > 0
                          ? ` (${cutoffLabel(left)})`
                          : g.s.cutoffPassed
                            ? " : heure passée"
                            : ""}
                      </span>
                    )}
                  </p>
                  {progress && g.s.franco && (
                    <MinimumBar progress={progress} min={g.s.franco.min} unit={g.s.franco.unit} className="mt-3" />
                  )}
                  {/* Date de livraison (v0.301, demande du porteur) : un seul bouton ; il ouvre les jours où ce fournisseur peut livrer. */}
                  <div className="mt-3" data-cart-delivery>
                    <button
                      type="button"
                      onClick={() => setOpt(g.s.id, { pick: !o.pick })}
                      aria-expanded={!!o.pick}
                      data-cart-date-button
                      className={cn(
                        "flex h-12 w-full items-center gap-3 rounded-2xl border bg-surface-2/60 px-3 text-left touch-manipulation",
                        dateOk ? "border-transparent" : "border-danger/40",
                      )}
                    >
                      <CalendarDays className="h-5 w-5 shrink-0 text-accent" aria-hidden />
                      <span className="min-w-0 flex-1 truncate text-sm">
                        <span className="text-muted">Livraison </span>
                        <b className={dateOk ? "text-fg" : "text-danger"}>{o.date ? dayLabel(o.date) : "à choisir"}</b>
                      </span>
                      <ChevronDown
                        className={cn("h-5 w-5 shrink-0 text-muted transition-transform", o.pick && "rotate-180")}
                        aria-hidden
                      />
                    </button>
                    <HolidayDelivery date={o.date} />
                    {o.pick && (
                      <div className="mt-2 rounded-2xl border border-border bg-surface p-2" data-cart-days>
                        {pairs && (
                          <p className="px-1 pb-2 text-xs font-medium text-accent" data-cart-rhythm>
                            Commande {pairs}
                            {g.s.cutoff ? ` · avant ${g.s.cutoff.replace(":00", " h").replace(":", " h ")}` : ""}
                          </p>
                        )}
                        {possible.length ? (
                          <div
                            className="grid grid-cols-4 gap-1.5"
                            role="group"
                            aria-label={`Date de livraison ${g.s.name}`}
                          >
                            {possible.map((c) => (
                              <button
                                key={c.date}
                                type="button"
                                aria-pressed={o.date === c.date}
                                onClick={() => setOpt(g.s.id, { date: c.date, pick: false })}
                                title={`Livraison possible le ${dayLabel(c.date)}`}
                                data-cart-day={c.date}
                                data-ok="1"
                                className={cn(
                                  "flex h-12 min-w-0 flex-col items-center justify-center rounded-xl border text-xs leading-tight touch-manipulation",
                                  o.date === c.date
                                    ? "border-accent bg-accent text-white"
                                    : "border-border bg-surface font-semibold text-fg hover:border-accent",
                                )}
                              >
                                <span>{WEEKDAYS[isoWeekdayOf(c.date) - 1]!.short}</span>
                                <span className="num text-meta">
                                  {Number(c.date.slice(8, 10))}/{c.date.slice(5, 7)}
                                </span>
                              </button>
                            ))}
                          </div>
                        ) : (
                          <p className="p-2 text-xs text-muted">
                            Aucune livraison possible dans les 14 prochains jours d&apos;après les réglages de ce
                            fournisseur.
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                  {adv && adv.moves.length > 0 && (
                    <div
                      className="mt-3 rounded-xl border border-warning/30 bg-warning/8 p-3 text-xs"
                      data-minimum-advice
                    >
                      <p className="mb-1.5 font-medium">
                        Minimum non atteint : ces produits sont aussi chez un fournisseur déjà au minimum.
                      </p>
                      <ul className="space-y-1">
                        {adv.moves.slice(0, 4).map((m) => (
                          <li key={m.itemId} className="flex items-center justify-between gap-2">
                            <span>
                              {m.name} → {sup.get(m.to)?.name} (
                              {m.extraHt.gt(0)
                                ? `+${formatEUR(Money.of(m.extraHt))}`
                                : m.extraHt.lt(0)
                                  ? `−${formatEUR(Money.of(m.extraHt.abs()))}`
                                  : "même prix"}
                              )
                            </span>
                            <button
                              type="button"
                              className="min-h-11 shrink-0 px-2 font-semibold text-accent touch-manipulation"
                              onClick={() => {
                                const l = cart.find((x) => x.itemId === m.itemId);
                                const it = byId.get(m.itemId);
                                if (l && it) setLine(m.itemId, m.to, amountAt(it, l.supplierId, m.to, l.amount));
                              }}
                            >
                              Déplacer
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {faster.some((m) => m.from === g.s.id) && (
                    <div className="mt-3 rounded-xl border border-accent/30 bg-accent/5 p-3 text-xs" data-faster-advice>
                      <p className="mb-1.5 font-medium">
                        {g.fst && !g.fst.ok
                          ? "Franco non atteint : ces produits peuvent arriver plus vite ailleurs."
                          : "Plus rapide ailleurs, si c'est urgent :"}
                      </p>
                      <ul className="space-y-1">
                        {faster
                          .filter((m) => m.from === g.s.id)
                          .slice(0, 6)
                          .map((m) => (
                            <li key={m.itemId} className="flex items-center justify-between gap-2" data-faster-move>
                              <span>
                                {m.name} chez {sup.get(m.to)?.name} : livré {dayLabel(m.delivery)} (
                                {extraLabel(m.extraHt)})
                              </span>
                              <button
                                type="button"
                                className="min-h-11 shrink-0 px-2 font-semibold text-accent touch-manipulation"
                                onClick={() => moveFaster(m)}
                              >
                                Passer chez {sup.get(m.to)?.name}
                              </button>
                            </li>
                          ))}
                      </ul>
                    </div>
                  )}
                  <ul className="mt-3 divide-y divide-border">
                    {g.lines.map(({ line, it, ht }) => {
                      const off = it.offers.find((x) => x.supplierId === g.s.id)!;
                      const pk = packOf(it, g.s.id);
                      return (
                        <li key={it.itemId} className="flex items-start gap-3 py-3" data-cart-line>
                          <ProductThumb src={it.image} fallback={productIllustration(it.name, it.family)} />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-start justify-between gap-2">
                              <p className="line-clamp-2 min-w-0 font-semibold leading-snug text-accent">{it.name}</p>
                              <span className="num shrink-0 font-semibold">{formatEUR(ht)}</span>
                            </div>
                            <p className="truncate text-xs text-muted">
                              {pk.size ? `${pk.label ?? "Colis"} de ${unitCount(pk.size, it.unit)}` : it.unit} ·{" "}
                              <span className="num">
                                {formatUnitPrice(off.unitPriceHt)} / {it.unit}
                              </span>
                            </p>
                            <div
                              className="mt-2 inline-flex items-center gap-1 rounded-2xl border border-border bg-surface p-1"
                              data-stepper
                            >
                              <button
                                type="button"
                                aria-label={`Retirer un ${it.name}`}
                                onClick={() => setLine(it.itemId, g.s.id, step(line.amount, -1))}
                                className="grid h-10 w-10 place-items-center rounded-full bg-surface-2 touch-manipulation"
                              >
                                <Minus className="h-4 w-4" />
                              </button>
                              <span className="w-24 text-center leading-tight">
                                <span className="num block truncate text-body font-bold">
                                  {unitCount(line.amount, pk.size ? (pk.label ?? "colis") : it.unit)}
                                </span>
                                {pk.size && (
                                  <span className="num block truncate text-xs text-muted">
                                    {unitCount(qtyOf(it, g.s.id, line.amount).toString(), it.unit)}
                                  </span>
                                )}
                              </span>
                              <button
                                type="button"
                                aria-label={`Ajouter un ${it.name}`}
                                onClick={() => setLine(it.itemId, g.s.id, step(line.amount, 1))}
                                className="grid h-10 w-10 place-items-center rounded-full bg-surface-2 touch-manipulation"
                              >
                                <Plus className="h-4 w-4" />
                              </button>
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                  {missing.length > 0 && (
                    <div className="mt-3 rounded-2xl bg-success/8 p-3 text-meta sm:p-4" data-cart-recommendation>
                      <p className="flex items-center gap-2 font-semibold">
                        <Sparkles className="h-4 w-4 text-success" aria-hidden />
                        Recommandation
                      </p>
                      <ul className="mt-2 space-y-1.5">
                        {missing.slice(0, 5).map((it) => (
                          <li key={it.itemId} className="flex items-center justify-between gap-2">
                            <span>
                              {it.name} : {proposedLabel(it, g.s.id)}
                            </span>
                            <button
                              type="button"
                              className="min-h-11 shrink-0 px-2 font-semibold text-accent touch-manipulation"
                              onClick={() => setLine(it.itemId, g.s.id, proposedFor(it, g.s.id))}
                            >
                              Ajouter<span className="sr-only"> {it.name}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {o.showComment || o.comment ? (
                    <label className="mt-3 block text-meta font-medium">
                      Commentaire pour {g.s.name}
                      <textarea
                        value={o.comment}
                        maxLength={500}
                        rows={2}
                        onChange={(e) => setOpt(g.s.id, { comment: e.target.value })}
                        className="mt-1 block w-full rounded-xl border border-border bg-field p-3 text-sm"
                        placeholder="Ex. livrer par l'entrée de service"
                        data-cart-comment
                      />
                    </label>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setOpt(g.s.id, { showComment: true })}
                      className="mt-3 inline-flex min-h-10 items-center gap-2 text-left text-meta font-semibold"
                    >
                      <Plus className="h-4 w-4 shrink-0" aria-hidden />
                      Ajouter un commentaire
                    </button>
                  )}
                  {g.s.noCustomerRef && (
                    <p
                      className="mt-3 flex items-start gap-2 rounded-xl border border-danger/25 bg-danger/5 p-3 text-meta text-danger"
                      data-cart-no-customer-ref
                    >
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                      <span className="min-w-0">
                        <b>Numéro client manquant.</b> Le bon indiquera « Code client : À communiquer ».{" "}
                        <Link href={`/fournisseurs/${g.s.id}`} className="underline">
                          À saisir sur la fiche du fournisseur.
                        </Link>
                      </span>
                    </p>
                  )}
                  {!g.s.email && (
                    <p
                      className="mt-3 flex items-start gap-2 rounded-xl border border-danger/25 bg-danger/5 p-3 text-meta text-danger"
                      data-cart-no-email
                    >
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                      <span className="min-w-0">
                        <b>Pas d&apos;e-mail de commande.</b> Le bon ne partira pas tout seul :{" "}
                        <Link href={`/fournisseurs/${g.s.id}`} className="underline">
                          ajoutez l&apos;e-mail sur sa fiche
                        </Link>
                        {g.s.phone ? `, ou appelez le ${g.s.phone} après l'envoi` : ", ou transmettez le bon vous-même"}
                        .
                      </span>
                    </p>
                  )}
                </section>
              );
            })}
          </div>
          <aside className="min-w-0 lg:sticky lg:top-[96px] lg:self-start">
            <div className="rounded-3xl border border-border bg-surface p-5 shadow-xs" data-cart-summary>
              <h3 className="text-lg font-bold">Récapitulatif</h3>
              <ul className="mt-3 space-y-2 border-b border-border pb-3 text-meta">
                {groups.map((g) => (
                  <li key={g.s.id} className="flex justify-between gap-3">
                    <span className="truncate text-accent">{g.s.name}</span>
                    <span className="num">{formatEUR(g.ht)}</span>
                  </li>
                ))}
                <CartFees fees={fees} />
              </ul>
              <div className="mt-3 flex items-baseline justify-between">
                <span className="text-sm font-semibold">Total HT</span>
                <span className="num text-3xl font-bold tracking-tight">{formatEUR(total)}</span>
              </div>
              {groups.length > 0 && (
                <div className="mt-4 space-y-3" data-cart-poste={poste}>
                  <div className="grid grid-cols-4 gap-1" role="radiogroup" aria-label="Poste">
                    {COST_CENTERS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        role="radio"
                        aria-checked={poste === c}
                        onClick={() => setPosteChoice(c)}
                        data-poste={c}
                        className={cn(
                          "h-10 rounded-xl border text-meta font-semibold touch-manipulation",
                          poste === c
                            ? "border-accent bg-accent text-white"
                            : "border-border bg-surface text-fg hover:border-accent",
                        )}
                      >
                        {COST_CENTER_LABELS[c]}
                      </button>
                    ))}
                  </div>
                  {posteBudget && <BudgetBar b={posteBudget} adding={total.toFixed()} />}
                </div>
              )}
              {canManage && groups.length > 0 && (
                <div className="mt-4 space-y-2">
                  {offline && (
                    <p
                      className="rounded-lg bg-warning/10 px-3 py-2 text-meta font-medium text-warning"
                      role="status"
                      data-cart-offline
                    >
                      Sans réseau : le panier est gardé sur cet appareil. Validez-le dès que le réseau revient.
                    </p>
                  )}
                  {s.status === "error" && s.message && <Alert tone="danger" title={s.message} />}
                  {badDate && (
                    <p className="text-xs text-danger">
                      Choisissez une date de livraison possible pour {badDate.s.name}.
                    </p>
                  )}
                  <label className="flex items-center gap-2 text-xs text-muted">
                    <input
                      type="checkbox"
                      checked={email}
                      onChange={(e) => setEmail(e.target.checked)}
                      data-cart-email
                    />{" "}
                    Envoyer chaque bon par e-mail au fournisseur
                  </label>
                  {francoAsk && below.length > 0 ? (
                    <div
                      className="space-y-2 rounded-2xl border border-danger/25 bg-danger/5 p-3 text-meta"
                      data-cart-franco
                    >
                      <p className="font-semibold text-danger">
                        Franco non atteint :{" "}
                        {below.length === groups.length
                          ? "aucune commande ne peut partir."
                          : `${below.length} commande${below.length > 1 ? "s" : ""} ne peu${below.length > 1 ? "vent" : "t"} pas partir.`}
                      </p>
                      <ul className="space-y-1">
                        {below.map((g) => (
                          <li key={g.s.id}>
                            {g.s.name} : encore {francoAmount(g.fst!.franco.unit, g.fst!.missing).replace(/ HT$/, "")}{" "}
                            pour {francoAmount(g.fst!.franco.unit, g.fst!.franco.min)}
                          </li>
                        ))}
                      </ul>
                      {below.length < groups.length && (
                        <>
                          <p className="text-muted">
                            Elle{below.length > 1 ? "s restent" : " reste"} dans le panier, en attente du franco.
                          </p>
                          <Button
                            type="button"
                            className="w-full"
                            disabled={pending || !!badDate}
                            onClick={() => submit(true, true)}
                            data-cart-send-franco
                          >
                            Valider les {groups.length - below.length} commande
                            {groups.length - below.length > 1 ? "s" : ""} au franco
                          </Button>
                        </>
                      )}
                      <Button type="button" variant="secondary" className="w-full" onClick={() => setFrancoAsk(false)}>
                        Compléter le panier
                      </Button>
                    </div>
                  ) : (
                    <Button
                      type="button"
                      className="w-full"
                      disabled={pending || !!badDate}
                      onClick={() => (below.length ? setFrancoAsk(true) : submit(true))}
                      data-cart-send
                    >
                      {pending
                        ? "Envoi…"
                        : toValidate
                          ? "Envoyer pour validation"
                          : email
                            ? "Valider et envoyer"
                            : "Valider les commandes"}
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="secondary"
                    className="w-full"
                    disabled={pending || !!badDate}
                    onClick={() => submit(false)}
                  >
                    Enregistrer en brouillon
                  </Button>
                </div>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="mt-2 inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-border bg-surface text-sm font-semibold hover:bg-surface-2"
              >
                <Plus className="h-4 w-4" aria-hidden />
                Ajouter d&apos;autres produits
              </button>
              <p className="mt-2 text-center text-xs text-muted">
                {groups.length} commande{groups.length > 1 ? "s" : ""} fournisseur
              </p>
            </div>
          </aside>
        </div>
      </div>
    );

  return (
    <div className="pb-28 lg:pb-8" data-catalog>
      {/* Lecteur d'écran : le panier change plus bas dans la page, sans rien annoncer. */}
      <p role="status" className="sr-only" data-cart-said>
        {cart.length ? `Panier : ${pluriel(cart.length, "produit")}, ${formatEUR(total)} hors taxes` : ""}
      </p>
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
        <Link
          href="/achats/receptions"
          className="-mb-px flex h-11 shrink-0 items-center border-b-2 border-transparent px-3 text-base font-medium sm:h-12 sm:text-lead text-muted hover:text-fg touch-manipulation"
        >
          Réception
        </Link>
      </nav>
      {cartNotices}

      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_300px] lg:gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        {/* Audit Achats 23/12 : la colonne des produits est un conteneur ; sur iPad, panier ouvert à droite, elle ne fait
            que ~500 px et la ligne produit passait en colonnes trop tôt (nom écrasé, un mot par ligne). */}
        <div className="@container min-w-0">
          <div className="sticky [@media(max-height:640px)]:static top-16 z-10 -mx-4 mb-2 space-y-2 bg-canvas/95 px-4 pb-2 pt-1 sm:mb-3 sm:space-y-3 sm:pt-2 backdrop-blur lg:static lg:mx-0 lg:bg-transparent lg:px-0 lg:backdrop-blur-none">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setDrawer(true)}
                aria-haspopup="dialog"
                aria-label="Fournisseurs"
                data-supplier-filter
                className={cn(
                  "flex h-12 shrink-0 items-center gap-2 rounded-2xl border px-3 text-body font-semibold shadow-xs touch-manipulation sm:h-14 sm:px-4",
                  onlySup.length ? "border-accent bg-accent text-white" : "border-border bg-surface",
                )}
              >
                <Store className="h-5 w-5" aria-hidden />
                <span className="hidden @2xl:inline">Fournisseurs</span>
                {onlySup.length > 0 && (
                  <span className="num rounded-full bg-white/90 px-2 text-meta text-accent">{onlySup.length}</span>
                )}
                <ChevronDown className="h-4 w-4" aria-hidden />
              </button>
              <label className="relative block flex-1">
                <Search
                  className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-muted"
                  aria-hidden
                />
                <span className="sr-only">Rechercher un produit</span>
                <input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Rechercher parmi vos produits"
                  className="h-12 w-full rounded-2xl border border-border bg-surface pl-11 pr-4 text-base sm:h-14 shadow-xs placeholder:text-muted"
                />
              </label>
              <button
                type="button"
                aria-label="Mes favoris"
                aria-pressed={favOnly}
                onClick={() => setFavOnly(!favOnly)}
                className={cn(
                  "grid h-12 w-12 shrink-0 place-items-center rounded-2xl border touch-manipulation sm:h-14 sm:w-14",
                  favOnly ? "border-accent bg-accent text-white" : "border-border bg-surface",
                )}
              >
                <Heart className={cn("h-5 w-5", favOnly && "fill-current")} aria-hidden />
              </button>
              <div
                className="hidden h-14 shrink-0 items-center gap-1 rounded-2xl bg-surface-2 p-1 sm:flex"
                role="group"
                aria-label="Affichage"
              >
                <button
                  type="button"
                  aria-label="Affichage en grille"
                  aria-pressed={view === "grille"}
                  onClick={() => setView("grille")}
                  className={cn(
                    "grid h-12 w-12 place-items-center rounded-xl touch-manipulation",
                    view === "grille" ? "bg-surface shadow-xs" : "text-muted",
                  )}
                >
                  <LayoutGrid className="h-5 w-5" aria-hidden />
                </button>
                <button
                  type="button"
                  aria-label="Affichage en liste"
                  aria-pressed={view === "liste"}
                  onClick={() => setView("liste")}
                  className={cn(
                    "grid h-12 w-12 place-items-center rounded-xl touch-manipulation",
                    view === "liste" ? "bg-surface shadow-xs" : "text-muted",
                  )}
                >
                  <List className="h-5 w-5" aria-hidden />
                </button>
              </div>
            </div>
            <div
              className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 lg:mx-0 lg:px-0"
              role="group"
              aria-label="Filtrer"
            >
              {chips.map((c) => (
                <button
                  key={c.key}
                  type="button"
                  onClick={() => setFilter(c.key)}
                  aria-pressed={filter === c.key}
                  className={cn(
                    "flex h-11 shrink-0 items-center gap-2 rounded-full border pl-1.5 pr-4 text-body font-semibold touch-manipulation sm:h-14 sm:pl-2",
                    !c.image && "pl-5",
                    filter === c.key ? "border-accent bg-accent text-white" : "border-border bg-surface text-fg",
                  )}
                >
                  {c.image && <ProductThumb src={c.image} size="sm" />}
                  {c.label}
                  {c.count != null && (
                    <span
                      className={cn(
                        "num rounded-full px-2 py-0.5 text-meta",
                        filter === c.key ? "bg-white/90 text-accent" : "bg-surface-2 text-muted",
                      )}
                    >
                      {c.count}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>

          <p ref={top} className="mb-1 scroll-mt-48 text-xs text-accent sm:mb-3 sm:text-meta">
            {shown.length} produit{shown.length > 1 ? "s" : ""}
            {pages > 1 && !showAll ? ` · page ${current} sur ${pages}` : ""}
          </p>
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

          {pages > 1 && showAll && (
            <nav aria-label="Pages" className="flex justify-center py-6" data-catalog-pages>
              <button
                type="button"
                onClick={() => {
                  setShowAll(false);
                  goPage(1);
                }}
                className={showAllClass + " touch-manipulation"}
                data-show-all="on"
              >
                <List className="h-5 w-5" aria-hidden />
                Par pages
              </button>
            </nav>
          )}
          {pages > 1 && !showAll && (
            <nav
              aria-label="Pages"
              className="flex flex-wrap items-center justify-center gap-3 py-6"
              data-catalog-pages
            >
              <button
                type="button"
                disabled={current <= 1}
                onClick={() => goPage(current - 1)}
                className="inline-flex h-12 items-center gap-1.5 rounded-2xl border border-border bg-surface px-4 text-body font-semibold shadow-xs touch-manipulation disabled:opacity-40"
              >
                <ArrowLeft className="h-5 w-5" aria-hidden />
                Précédent
              </button>
              <span className="num min-w-20 text-center text-body font-semibold" aria-current="page" data-catalog-page>
                {current} / {pages}
              </span>
              <button
                type="button"
                onClick={() => setShowAll(true)}
                className={showAllClass + " touch-manipulation"}
                data-show-all="off"
              >
                <List className="h-5 w-5" aria-hidden />
                Tout afficher
              </button>
              <button
                type="button"
                disabled={current >= pages}
                onClick={() => goPage(current + 1)}
                className="inline-flex h-12 items-center gap-1.5 rounded-2xl border border-border bg-surface px-4 text-body font-semibold shadow-xs touch-manipulation disabled:opacity-40"
              >
                Suivant
                <ArrowRight className="h-5 w-5" aria-hidden />
              </button>
            </nav>
          )}
          {shown.length > 0 && (
            <p className="mt-2 text-xs text-muted">
              <Link href="/produits/credits" className="hover:underline">
                Photos des produits : Wikimedia Commons, auteurs et licences
              </Link>
            </p>
          )}
        </div>

        <aside className="hidden lg:block" aria-label="Votre panier">
          <div className="sticky top-[96px] rounded-3xl border border-border bg-surface p-5 shadow-xs" data-cart-aside>
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-bold">Votre panier</h2>
              <span className="num grid h-7 min-w-7 place-items-center rounded-lg bg-accent/10 px-1.5 text-meta font-bold text-accent">
                {cart.length}
              </span>
            </div>
            {!groups.length ? (
              <p className="mt-4 text-meta text-muted">Ajoutez des produits : ils se rangent ici par fournisseur.</p>
            ) : (
              <ul className="mt-4 space-y-3 border-b border-border pb-4">
                {groups.map((g) => (
                  <li key={g.s.id}>
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="truncate text-meta font-bold uppercase">{g.s.name}</span>
                      <span className="num text-meta font-semibold">{formatEUR(g.ht)}</span>
                    </div>
                    <p className="text-xs text-muted">
                      {g.fst
                        ? !g.fst.ok
                          ? `${francoLabel(g.fst.franco)} : encore ${francoAmount(g.fst.franco.unit, g.fst.missing).replace(/ HT$/, "")}`
                          : "Franco atteint"
                        : "Franco non renseigné"}
                    </p>
                  </li>
                ))}
                <CartFees fees={fees} />
              </ul>
            )}
            <div className="mt-4 flex items-baseline justify-between">
              <span className="text-sm font-semibold">Total HT</span>
              <span className="num text-3xl font-bold tracking-tight">{formatEUR(total)}</span>
            </div>
            {posteBudget && <BudgetBar b={posteBudget} adding={total.toFixed()} className="mt-4" />}
            {offline && (
              <p
                className="mt-3 rounded-lg bg-warning/10 px-3 py-2 text-meta font-medium text-warning"
                data-cart-offline
              >
                Sans réseau : le panier est gardé sur cet appareil et partira au retour du réseau.
              </p>
            )}
            <Button
              type="button"
              className="mt-4 w-full"
              disabled={!cart.length}
              onClick={() => setOpen(true)}
              data-cart-open
            >
              Vérifier mon panier <ArrowRight className="h-4 w-4" aria-hidden />
            </Button>
          </div>
        </aside>
      </div>

      {cart.length > 0 && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          data-cart-banner
          className="fixed inset-x-3 bottom-[calc(var(--tabbar-h)+0.5rem)] z-30 mx-auto flex max-w-3xl flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl bg-accent px-4 py-4 couche:py-1.5 text-left sm:px-5 text-white shadow-float touch-manipulation lg:hidden"
        >
          <span className="relative shrink-0">
            <ShoppingCart className="h-7 w-7" aria-hidden />
            <span className="num absolute -right-2 -top-2 grid h-5 min-w-5 place-items-center rounded-md bg-white px-1 text-xs font-bold text-accent">
              {cart.length}
            </span>
          </span>
          {/* Grands textes : le total passe dessous au lieu d'écraser le libellé lettre par lettre. */}
          <span className="min-w-0 flex-1 basis-20">
            <span className="block text-lead font-bold">Voir mon panier</span>
            {/* Une seule ligne : sur un petit téléphone, la barre en prenait sept. Très grands textes : ligne masquée. */}
            <span className={`block text-meta opacity-80 ${offline ? "" : "truncate [[data-grand-texte]_&]:hidden"}`}>
              {offline ? (
                <span data-cart-offline>Sans réseau · gardé sur l&apos;appareil, envoi au retour</span>
              ) : posteGauge?.pct != null ? (
                <span data-cart-banner-budget>
                  {COST_CENTER_LABELS[poste]} {posteGauge.pct} %
                  {posteGauge.state === "depasse" && (
                    <TriangleAlert aria-label="budget dépassé" className="ml-1 inline h-3.5 w-3.5 -mt-0.5" />
                  )}
                </span>
              ) : (
                <>
                  {cart.length} référence{cart.length > 1 ? "s" : ""} · {groups.length} fournisseur
                  {groups.length > 1 ? "s" : ""}
                  {sharedBy ? ` · partagé` : ""}
                </>
              )}
            </span>
          </span>
          <span className="num ml-auto text-lead font-bold">{formatEUR(total)}</span>
          <ArrowRight className="hidden h-6 w-6 shrink-0 sm:block" aria-hidden />
        </button>
      )}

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

function CartFees({ fees }: { fees: Money }) {
  if (fees.isZero()) return null;
  return (
    <li className="flex justify-between gap-3 text-meta text-muted" data-cart-fees>
      <span>Frais de livraison</span>
      <span className="num">{formatEUR(fees)}</span>
    </li>
  );
}

type SupplierOpts = { date: string; comment: string; showComment: boolean; pick?: boolean };

/** Volet « Fournisseurs » : n'afficher que les produits des fournisseurs cochés. */
/** Gestes de la liste, stables d'un rendu à l'autre (la ligne mémorisée ne se redessine pas pour rien). */
type RowActions = {
  setLine: (itemId: string, supplierId: string, amount: string) => void;
  add: (it: CatalogItem, supplierId?: string) => void;
  toggleFav: (id: string) => void;
};

/**
 * Une ligne (ou carte) produit de Commander, mémorisée (v0.666) : un « + », un favori ou un changement de fournisseur ne
 * redessine plus que la ligne touchée, au lieu des 50 produits de la page (ou de tous avec « Tout afficher »).
 */
const ShopRow = memo(function ShopRow({
  it,
  line,
  fav,
  onlySup,
  view,
  canManage,
  sup,
  act,
}: {
  it: CatalogItem;
  line: CartLine | undefined;
  fav: boolean;
  onlySup: string[];
  view: "liste" | "grille";
  canManage: boolean;
  sup: Map<string, Supplier>;
  act: RowActions;
}) {
  const chosen =
    line?.supplierId ??
    (onlySup.length ? it.offers.find((o) => onlySup.includes(o.supplierId))?.supplierId : undefined) ??
    it.cheapest ??
    it.offers[0]!.supplierId;
  const offer = it.offers.find((o) => o.supplierId === chosen)!;
  const cs = sup.get(chosen);
  const supplierLine = (
    <span className="relative flex min-w-0 items-center gap-2 text-meta text-muted">
      {cs && <SupplierAvatar id={cs.id} name={cs.name} logo={cs.logo} size="sm" />}
      <span className="min-w-0 truncate">
        {cs?.name}
        {it.offers.length > 1 ? ` · ${it.offers.length} offres` : ""}
      </span>
      {it.offers.length > 1 && <ChevronRight className="h-4 w-4 shrink-0" aria-hidden />}
      {it.offers.length > 1 && (
        <select
          aria-label={`Fournisseur pour ${it.name}`}
          value={chosen}
          onChange={(e) =>
            act.setLine(
              it.itemId,
              e.target.value,
              line ? amountAt(it, line.supplierId, e.target.value, line.amount) : proposedFor(it, e.target.value),
            )
          }
          className="absolute inset-0 cursor-pointer opacity-0"
        >
          {it.offers.map((o) => (
            <option key={o.supplierId} value={o.supplierId}>
              {sup.get(o.supplierId)?.name} ·{" "}
              {o.normalized
                ? `${formatUnitPrice(o.normalized)} ${it.baseLabel}`
                : `${formatUnitPrice(o.unitPriceHt)} / ${it.unit}`}
              {o.supplierId === it.cheapest ? " · le moins cher" : ""}
            </option>
          ))}
        </select>
      )}
    </span>
  );
  const price = (
    <div className="min-w-0 flex-1 basis-20 @2xl:flex-none @2xl:text-right" data-price>
      {offer.packSize ? (
        // Commandé au colis (bug porteur 14/12 : « 1,56 € / bouteille » pour un pack de 6) : le prix du colis d'abord, l'unité dessous.
        <>
          <p className="num text-xl font-bold leading-tight">
            {packPrice(offer.packSize, offer.unitPriceHt)}
            <span className="text-sm font-normal text-muted">
              {" "}
              / {(offer.packLabel ?? "Colis").toLowerCase()} de {unitCount(offer.packSize, it.unit)}
            </span>
          </p>
          <p className="num text-meta text-muted">
            {formatUnitPrice(offer.normalized ?? offer.unitPriceHt)}{" "}
            {offer.normalized ? it.baseLabel.replace(/^par /, "/ ") : `/ ${it.unit}`}
          </p>
        </>
      ) : (
        <p className="num text-xl font-bold leading-tight">
          {formatUnitPrice(offer.normalized ?? offer.unitPriceHt)}
          <span className="text-sm font-normal text-muted">
            {" "}
            {offer.normalized ? it.baseLabel.replace(/^par /, "/ ") : `/ ${it.unit}`}
          </span>
        </p>
      )}
    </div>
  );
  const control = !canManage ? null : line ? (
    <div className="flex min-w-0 max-w-full items-center gap-1" data-stepper>
      <button
        type="button"
        aria-label={`Retirer un ${it.name}`}
        onClick={(e) => {
          followFocus(e.currentTarget, "[data-add]");
          act.setLine(it.itemId, line.supplierId, step(line.amount, -1));
        }}
        className="grid h-12 w-12 place-items-center rounded-2xl border border-border bg-surface touch-manipulation"
      >
        <Minus className="h-5 w-5" />
      </button>
      <CartQuantity name={it.name} amount={line.amount} onAmount={(v) => act.setLine(it.itemId, line.supplierId, v)} />
      <button
        type="button"
        aria-label={`Ajouter un ${it.name}`}
        onClick={() => act.setLine(it.itemId, line.supplierId, step(line.amount, 1))}
        className="grid h-12 w-12 place-items-center rounded-2xl bg-accent text-white touch-manipulation"
      >
        <Plus className="h-5 w-5" />
      </button>
    </div>
  ) : (
    <button
      type="button"
      onClick={(e) => {
        followFocus(e.currentTarget, "[data-stepper] button:last-of-type");
        act.add(it, chosen);
      }}
      className="inline-flex h-12 items-center gap-2 rounded-2xl border border-border bg-surface px-5 text-base font-semibold shadow-xs touch-manipulation hover:border-border-strong"
      data-add
    >
      <Plus className="h-5 w-5" aria-hidden />
      <span>
        Ajouter<span className="sr-only"> {it.name}</span>
      </span>
    </button>
  );
  const heart = (
    <button
      type="button"
      aria-label={fav ? `Retirer ${it.name} des favoris` : `Ajouter ${it.name} aux favoris`}
      aria-pressed={fav}
      onClick={() => act.toggleFav(it.itemId)}
      className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-muted touch-manipulation"
    >
      <Heart className={cn("h-6 w-6", fav && "fill-danger text-danger")} aria-hidden />
    </button>
  );
  return view === "grille" ? (
    <li
      key={it.itemId}
      className="flex flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-xs"
      data-catalog-item={it.name}
    >
      <div className="relative aspect-[4/3] bg-surface-2/60">
        <ProductThumb src={it.image} size="lg" fallback={productIllustration(it.name, it.family)} />
        <span className="absolute right-1 top-1 rounded-full bg-surface/80">{heart}</span>
      </div>
      <div className="flex flex-1 flex-col gap-2 p-3">
        <p className="font-bold leading-snug">{it.name}</p>
        {supplierLine}
        {it.suggested && !line && (
          <p className="text-xs text-warning" data-suggested={it.suggestedFrom ?? undefined}>
            {it.suggestedFrom === "habitude" ? "D'habitude" : "Proposé"} : {proposedLabel(it, chosen)}
          </p>
        )}
        <div className="mt-auto space-y-2 pt-1">
          {price}
          <div className="flex justify-end">{control}</div>
        </div>
      </div>
    </li>
  ) : (
    <li
      key={it.itemId}
      className="py-3.5 [contain-intrinsic-size:auto_139px] [content-visibility:auto] sm:py-5 sm:[contain-intrinsic-size:auto_97px] lg:[contain-intrinsic-size:auto_80px]"
      data-catalog-item={it.name}
    >
      <div className="flex gap-3 sm:gap-4">
        {/* Une seule vignette (64 px sur téléphone, 96 px sur tablette) : une seule image chargée par produit. */}
        <ProductThumb src={it.image} size="row" fallback={productIllustration(it.name, it.family)} />
        <div className="min-w-0 flex-1 @2xl:flex @2xl:items-center @2xl:gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-base font-bold leading-snug sm:text-lead">{it.name}</p>
                {it.dishes.length > 0 && (
                  <p className="truncate text-xs text-accent" title={it.dishes.join(", ")}>
                    Sur la carte : {it.dishes.slice(0, 2).join(", ")}
                    {it.dishes.length > 2 ? ` +${it.dishes.length - 2}` : ""}
                  </p>
                )}
              </div>
              <span className="relative z-10 -mb-5 @2xl:hidden">{heart}</span>
            </div>
            {/* Le cœur déborde sur cette ligne : elle s'arrête avant lui, et la fiche perd 20 px de vide. */}
            <div className="mt-1.5 pr-12 @2xl:mt-3 @2xl:pr-0">{supplierLine}</div>
            {it.suggested && !line && (
              <p className="mt-1 text-xs text-warning" data-suggested={it.suggestedFrom ?? undefined}>
                {it.suggestedFrom === "habitude" ? "D'habitude" : "Proposé"} : {proposedLabel(it, chosen)}
              </p>
            )}
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 @2xl:mt-0 @2xl:justify-end">
            {price}
            {control}
            <span className="hidden @2xl:block">{heart}</span>
          </div>
        </div>
      </div>
    </li>
  );
});

/**
 * « Ajouter » laisse sa place aux boutons − / + (et l'inverse à zéro) : le bouton touché disparaît, et le lecteur d'écran ou
 * le clavier repartait du haut de la page (appli Commande, tour 33). Le bouton qui le remplace prend la suite.
 */
function followFocus(from: HTMLElement, next: string) {
  const row = from.closest("[data-catalog-item]");
  setTimeout(() => {
    if (!from.isConnected) row?.querySelector<HTMLElement>(next)?.focus({ preventScroll: true });
  }, 60);
}

function SupplierDrawer({
  suppliers,
  counts,
  selected,
  matching,
  onClose,
  onApply,
}: {
  suppliers: Supplier[];
  counts: Map<string, number>;
  selected: string[];
  matching: (ids: string[]) => number;
  onClose: () => void;
  onApply: (ids: string[]) => void;
}) {
  const [ids, setIds] = useState(selected);
  const [q, setQ] = useState("");
  const list = suppliers.filter((x) => !q.trim() || trouve(x.name, q));
  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label="Fournisseurs"
      data-supplier-drawer
    >
      <DialogKeyboard />
      <button
        type="button"
        aria-label="Fermer"
        onClick={onClose}
        className="absolute inset-0 bg-fg/30 backdrop-blur-sm"
      />
      <div className="relative flex h-full w-full max-w-md flex-col bg-surface shadow-float">
        <div className="flex items-center justify-between border-b border-border px-6 py-5">
          <h2 className="text-2xl font-bold">Fournisseurs</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="grid h-10 w-10 place-items-center rounded-full hover:bg-surface-2"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="px-6 pt-4">
          <p className="mb-2 text-meta text-muted">Les fournisseurs des offres retenues dans votre catalogue.</p>
          <label className="relative block">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
              aria-hidden
            />
            <span className="sr-only">Rechercher un fournisseur</span>
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Rechercher un fournisseur…"
              className="h-11 w-full rounded-xl border border-border bg-field pl-9 pr-3 text-sm"
            />
          </label>
        </div>
        <ul className="flex-1 divide-y divide-border overflow-y-auto px-6 py-2">
          {list.map((x) => (
            <li key={x.id}>
              <label className="flex cursor-pointer items-center gap-3 py-3">
                <input
                  type="checkbox"
                  checked={ids.includes(x.id)}
                  onChange={(e) => setIds((v) => (e.target.checked ? [...v, x.id] : v.filter((y) => y !== x.id)))}
                  className="h-5 w-5"
                />
                <SupplierAvatar id={x.id} name={x.name} logo={x.logo} size="sm" />
                <span className="min-w-0 flex-1 truncate font-medium">{x.name}</span>
                <span className="text-xs text-muted">
                  {counts.get(x.id) ?? 0} produit{(counts.get(x.id) ?? 0) > 1 ? "s" : ""}
                </span>
              </label>
            </li>
          ))}
        </ul>
        <div className="flex items-center justify-between gap-3 border-t border-border px-6 py-4">
          <Button type="button" variant="secondary" onClick={() => setIds([])}>
            Tout effacer
          </Button>
          <Button type="button" onClick={() => onApply(ids)} data-supplier-apply>
            Afficher {matching(ids)} produit{matching(ids) > 1 ? "s" : ""}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Pourquoi l'e-mail du bon n'est pas parti (AC-02) : jamais « Pas d'adresse e-mail » quand c'est la limite d'envoi. */
const MAIL_REASON: Record<string, string> = {
  sans_adresse: "Pas d'e-mail de commande sur sa fiche.",
  adresse_invalide: "Adresse e-mail invalide sur sa fiche.",
  sans_boite: "Aucune boîte d'envoi reliée. À relier sur le site ALTAIR : Connexions, Boîte Gmail d'envoi.",
  limite_envoi: "Limite d'envoi d'e-mails du jour atteinte.",
  erreur: "L'e-mail n'a pas pu être préparé.",
  aucun: "Envoi par e-mail non demandé.",
};

function CartDone({ s, kept }: { s: CartState; kept: string[] }) {
  // Audit Achats AC-01 : une commande validée dont l'e-mail n'est pas parti n'est pas « envoyée » : le fournisseur ne l'a pas.
  const toTransmit = s.results.filter((r) => r.number && r.mail && !r.mail.emailed);
  const allGood = toTransmit.length === 0 && s.results.every((r) => !r.error);
  return (
    <div className="mx-auto max-w-2xl space-y-4" data-cart-done>
      <div className="flex items-center gap-3">
        {allGood ? (
          <CheckCircle2 className="h-8 w-8 shrink-0 text-success" aria-hidden />
        ) : (
          <AlertCircle className="h-8 w-8 shrink-0 text-warning" aria-hidden />
        )}
        <h2 className="text-xl font-semibold">{s.message}</h2>
      </div>
      {toTransmit.length > 0 && (
        <p className="rounded-2xl border border-warning/40 bg-warning/10 p-3 text-sm" data-cart-transmit>
          {toTransmit.length > 1 ? "Ces fournisseurs n'ont" : "Ce fournisseur n'a"} pas reçu d&apos;e-mail : appelez-
          {toTransmit.length > 1 ? "les" : "le"} ou envoyez le bon vous-même.
        </p>
      )}
      {kept.length > 0 && (
        <p className="rounded-2xl border border-warning/30 bg-warning/10 p-3 text-sm" data-cart-kept>
          En attente du franco, toujours dans le panier : {kept.join(", ")}.
        </p>
      )}
      <ul className="space-y-2">
        {s.results.map((r) => (
          <li key={r.orderId}>
            <Link
              href={`/achats/commandes/${r.orderId}`}
              className="flex items-center gap-3 rounded-2xl border border-border bg-surface p-4 shadow-xs hover:border-border-strong"
            >
              <div className="min-w-0 flex-1">
                <p className="font-semibold">
                  {r.supplierName}
                  {r.number ? (
                    <>
                      {" · "}
                      <span className="whitespace-nowrap">{r.number}</span>
                    </>
                  ) : r.pendingApproval ? (
                    ""
                  ) : (
                    " · brouillon"
                  )}
                </p>
                <p className="text-xs text-muted">
                  Livraison {dayLabel(r.expectedDate)} · {formatEUR(Money.of(r.totalHt))} HT
                </p>
              </div>
              {r.error ? (
                <Badge tone="danger">Restée en brouillon</Badge>
              ) : r.pendingApproval ? (
                <Badge tone="warning">À valider</Badge>
              ) : r.mail?.emailed ? (
                <Badge tone="success">E-mail en route</Badge>
              ) : r.number ? (
                <Badge tone="warning">À transmettre</Badge>
              ) : (
                <Badge tone="neutral">Brouillon</Badge>
              )}
            </Link>
            {r.error && (
              <p role="alert" className="mt-1 px-1 text-xs text-danger">
                {r.error}
              </p>
            )}
            {r.number && !r.mail?.emailed && (
              <div className="mt-2 flex flex-wrap items-center gap-2 px-1" data-cart-transmit-actions>
                <span className="text-xs text-muted">{MAIL_REASON[r.mail?.reason ?? "aucun"]}</span>
                {(r.mail?.reason === "sans_adresse" || r.mail?.reason === "adresse_invalide") && (
                  <Link
                    href={`/fournisseurs/${r.supplierId}`}
                    className="inline-flex h-10 items-center rounded-btn border border-border bg-surface px-3 text-sm font-semibold"
                  >
                    Compléter sa fiche
                  </Link>
                )}
                {r.supplierPhone && (
                  <a
                    href={`tel:${r.supplierPhone.replace(/\(0\)/, "").replace(/[^\d+]/g, "")}`}
                    className="inline-flex h-10 items-center gap-1.5 rounded-btn bg-accent px-3 text-sm font-semibold text-white"
                  >
                    <Phone className="h-4 w-4" aria-hidden /> Appeler
                  </a>
                )}
                <a
                  href={`/achats/commandes/${r.orderId}/pdf?dl=1`}
                  className="inline-flex h-10 items-center rounded-btn border border-border bg-surface px-3 text-sm font-semibold"
                >
                  Bon de commande
                </a>
              </div>
            )}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Link
          href="/achats/receptions"
          className="inline-flex h-10 items-center rounded-btn bg-accent px-4 text-sm font-semibold text-white"
        >
          Voir les réceptions
        </Link>
        <a
          href="/achats/catalogue"
          className="inline-flex h-10 items-center rounded-btn border border-border bg-surface px-4 text-sm font-semibold"
        >
          Nouvelle commande
        </a>
      </div>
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
