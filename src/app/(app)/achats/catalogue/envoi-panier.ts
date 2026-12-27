"use client";
/** Envoi du panier : une commande par fournisseur, jamais deux fois ; les paniers sous le franco restent. */

import { useEffect, useRef, useState } from "react";
import { useChanged } from "@/lib/react/use-changed";

import { askConfirm } from "@/components/ui/confirm-dialog";
import { resteApresEnvoi } from "@/lib/purchasing/cart-sync";
import { orderDoubt } from "@/lib/purchasing/typing-doubts";

import { submitCartAction, type CartState } from "./actions";
import { type CostCenter } from "@/lib/purchasing/cost-centers";

import { avecDelai, sansCoupure } from "@/lib/web/coupure-reseau";
import { useEnvoiGarde } from "@/lib/react/use-envoi-garde";
import { fromUnits, packOf } from "@/lib/purchasing/cart-packs";

import { type CartGroup, type CartLine, type CatalogItem, type SupplierOpts } from "./commun";

/** L'envoi rend la main passé ce délai ; `submissionId` empêche une seconde commande si le premier était passé. */
const SUBMIT_WAIT_MS = 45_000;
export function useEnvoiPanier({
  establishmentId,
  cart,
  setCart,
  byId,
  groups,
  below,
  optOf,
  email,
  poste,
  onParti,
}: {
  establishmentId: string;
  cart: CartLine[];
  setCart: (lines: CartLine[]) => void;
  byId: Map<string, CatalogItem>;
  groups: CartGroup[];
  below: CartGroup[];
  optOf: (sid: string) => SupplierOpts;
  email: boolean;
  poste: CostCenter;
  /** Panier parti : le choix du poste repart de zéro. */ onParti: () => void;
}) {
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
  // Franco (v0.296) : les commandes sous le minimum restent dans le panier, en attente, après l'envoi des autres.
  // Lignes parties : une fois l'envoi réussi, le reste demeure au panier (franco non atteint, ou ajouté pendant l'envoi).
  const [sent, setSent] = useState<{ lines: CartLine[]; waiting: Set<string> }>({ lines: [], waiting: new Set() });
  const [addedMeanwhile, setAddedMeanwhile] = useState(0);
  const [kept, setKept] = useState<string[]>([]);
  const [francoAsk, setFrancoAsk] = useState(false);
  // Panier parti : le prochain envoi est un nouveau panier (nouvel identifiant), remis à zéro hors rendu.
  useEffect(() => {
    if (s.status === "success") submission.current = null;
  }, [s]);
  if (useChanged(s) && s.status === "success") {
    const left = resteApresEnvoi(cart, sent.lines);
    setCart(left);
    setAddedMeanwhile(left.filter((l) => !sent.waiting.has(l.supplierId)).length);
    onParti();
  }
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
    setSent({ lines, waiting: skip });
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
  return { s, pending, submit, kept, addedMeanwhile, francoAsk, setFrancoAsk };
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
