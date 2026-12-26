"use client";

import { unitCount } from "@/lib/format/quantite";

import { useCallback, useEffect, useRef, useState } from "react";

import { D } from "@/lib/finance";

import { loadSharedCartAction, saveSharedCartAction } from "./actions";

import { logged } from "@/lib/fallback";
import { noteEarlyGesture, replayEarlyGestures, type EarlyGestures } from "@/lib/purchasing/cart-early-gestures";
import { enFond } from "@/lib/web/coupure-reseau";

import { fromUnits, packKey, packOf, repack } from "@/lib/purchasing/cart-packs";
import { mergeCarts, sameCart } from "@/lib/purchasing/cart-sync";

import { type CartLine, type CatalogItem } from "./commun";
/**
 * Le panier de l'établissement : état, copie de l'appareil et échange avec le serveur. Lui seul demande ou envoie le panier
 * partagé ; l'écran ne fait que l'afficher.
 */
/**
 * Wi-Fi affiché sans Internet : l'appel reste en suspens plusieurs minutes. Passé ce délai, le panier reste sur l'appareil
 * (« sans réseau ») et se renvoie au retour du réseau.
 */
const SYNC_WAIT_MS = 12_000;

export function usePanierPartage({
  establishmentId,
  canManage,
  items,
  byId,
  ouvrirPanier,
}: {
  establishmentId: string;
  canManage: boolean;
  items: CatalogItem[];
  byId: Map<string, CatalogItem>;
  /** Fonction stable : appelée quand « comme d'habitude » a rempli le panier. */
  ouvrirPanier: () => void;
}) {
  const storeKey = `altair.panier.${establishmentId}`;
  const [cart, setCart] = useState<CartLine[]>([]);
  const cartRef = useRef<CartLine[]>([]);
  useEffect(() => {
    cartRef.current = cart;
  }, [cart]);
  const [loaded, setLoaded] = useState(false);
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
        ouvrirPanier();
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
  }, [canManage, storeKey, establishmentId, valid, noteLost, applyServer, push, items, ouvrirPanier]);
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
  const setLine = (itemId: string, supplierId: string, amount: string) => {
    if (!early.current.done) noteEarlyGesture(early.current.gestures, itemId, supplierId, amount);
    setCart((c) => {
      const rest = c.filter((l) => l.itemId !== itemId);
      const it = byId.get(itemId);
      const pack = it && packKey(it.unit, packOf(it, supplierId).size);
      return new D(amount || "0").gt(0) ? [...rest, { itemId, supplierId, amount, pack }] : rest;
    });
  };
  return { cart, setCart, setLine, offline, sharedBy, lost, setLost, repacked, setRepacked, push };
}
