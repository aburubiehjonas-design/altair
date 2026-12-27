"use client";
import { receptionTotals } from "@/lib/purchasing/reception-total";
import { stillToMeasure } from "@/lib/purchasing/reception-temperatures";
import { inPacks, stockQuantity, stockUnitPrice, type PackedLine } from "@/lib/purchasing/reception-packs";
import { useMemo, useState } from "react";
import { useOfflineQueue } from "@/components/purchasing/offline-queue";
import { receiveOrderAction, type OrderState } from "./actions";
import { D } from "@/lib/finance";
import { frPrice } from "@/lib/ui/quantity-input";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { useEnvoiGarde } from "@/lib/react/use-envoi-garde";
import { useStored, writeStored } from "@/lib/react/use-stored";
import { isRedirect } from "@/lib/purchasing/offline-send";
import {
  parseReceptionDraft,
  type ReceptionDraft,
  type ReceptionExtra as Extra,
} from "@/lib/purchasing/reception-draft";
import { fmtQ, idle, norm, okNum } from "./formulaire-commun";

export type ReceptionProps = {
  orderId: string;
  today: string;
  lines: {
    id: string;
    name: string;
    unit: string;
    quantity: string;
    unitPriceHt: string;
    packs: string | null;
    packLabel: string | null;
    /** Contrôle HACCP (v0.250) : catégorie devinée et température maximale (°C) ; null = produit sans température. */
    temp?: {
      category: string;
      label: string;
      max: string;
      /** Produit non reconnu : la température est proposée, seulement s'il est frais (CA01-03). */
      doubt?: boolean;
    } | null;
  }[];
  /** Relever les températures (droit d'enregistrer en HACCP) : elles partent au registre des contrôles à réception. */
  haccp?: boolean;
  /** Quantités et prix lus sur le bon de livraison photographié (null : valeurs de la commande). */
  prefill?: Record<string, { quantity: string; unitPriceHt: string | null }> | null;
  deliveryNoteNumber?: string | null;
};

/** Saisie d'une réception : valeurs de chaque produit, brouillon gardé sur l'appareil, écarts et totaux. */
export function useReception({ orderId, lines: rawLines, prefill, haccp = false }: ReceptionProps) {
  const offline = useOfflineQueue(`reception.${orderId}`, receiveOrderAction);
  const { guard } = offline;
  // Brouillon de réception (chantier appli Commande, 23/12/2026) : appli fermée au milieu d'une livraison de 30 produits,
  // tout était à refaire. La saisie reste sur l'appareil jusqu'à l'enregistrement.
  const draftKey = `altair.reception.${orderId}`;
  const send = useMemo(() => {
    const guarded = guard(receiveOrderAction);
    return async (prev: OrderState, f: FormData) => {
      try {
        return await guarded(prev, f);
      } catch (e) {
        if (isRedirect(e)) writeStored(draftKey, null);
        throw e;
      }
    };
  }, [guard, draftKey]);
  const [s, a, p] = useEnvoiGarde(send, idle);
  const aSubmit = useKeptSubmit(s, a);
  const lines = rawLines.map(inPacks);
  const [vals, setVals] = useState(() =>
    Object.fromEntries(
      lines.map((l) => {
        const pq = prefill?.[l.id]?.quantity,
          pp = prefill?.[l.id]?.unitPriceHt;
        return [
          l.id,
          {
            q: fmtQ(pq != null ? (l.size ? new D(pq).div(l.size).toString() : pq) : l.quantity),
            p: frPrice(pp != null ? (l.size ? new D(pp).times(l.size).toString() : pp) : l.unitPriceHt),
          },
        ];
      }),
    ),
  );
  /** Valeurs envoyées en unités de stock (quantité × contenu du colis, prix du colis ÷ contenu). */
  const sentQ = (l: PackedLine<(typeof rawLines)[number]>, q: string) => (okNum(q) ? stockQuantity(l, norm(q)) : q);
  const sentP = (l: PackedLine<(typeof rawLines)[number]>, pr: string) =>
    okNum(pr) ? stockUnitPrice(l, norm(pr)) : pr;
  const totals = receptionTotals(
    lines.map((l) => {
      const v = vals[l.id]!;
      return {
        quantity: String(l.quantity),
        unitPriceHt: String(l.unitPriceHt),
        received: okNum(v.q) ? norm(v.q) : null,
        receivedPrice: okNum(v.p) ? norm(v.p) : null,
      };
    }),
  );
  const { total } = totals;
  const anyGap =
    !totals.gap.isZero() ||
    lines.some((l) => {
      const v = vals[l.id]!;
      return !okNum(v.q) || !new D(norm(v.q)).eq(l.quantity);
    });
  const missingLines = lines.filter((l) => {
    const v = vals[l.id]!;
    return okNum(v.q) && new D(norm(v.q)).lt(l.quantity);
  });
  const [backorder, setBackorder] = useState(false);
  const [backorderDate, setBackorderDate] = useState("");
  const [visual, setVisual] = useState("");
  const [temps, setTemps] = useState<Record<string, string>>({});
  const [extra, setExtra] = useState<Record<string, Extra>>({});
  const [done, setDone] = useState<Set<string>>(() => new Set());
  const [openId, setOpenId] = useState<string | null>(null);
  const storedDraft = useStored(draftKey);
  const [draftSeen, setDraftSeen] = useState(false);
  const found = useMemo(
    () =>
      draftSeen
        ? null
        : parseReceptionDraft(
            storedDraft,
            rawLines.map((l) => l.id),
          ),
    [draftSeen, storedDraft, rawLines],
  );
  /** Garde la saisie d'un produit (à la fermeture de sa fenêtre). */
  const keepDraft = (doneIds: Set<string>) => {
    setDraftSeen(true);
    writeStored(draftKey, JSON.stringify({ vals, temps, extra, done: [...doneIds] } satisfies ReceptionDraft));
  };
  const openLine = lines.find((l) => l.id === openId) ?? null;
  /** Saisie d'avant l'ouverture de la fenêtre : « Annuler » la remet (avant, une quantité tapée puis annulée restait un écart). */
  const [before, setBefore] = useState<{ v: { q: string; p: string }; t?: string; x?: Extra } | null>(null);
  const openWindow = (id: string) => {
    setBefore({ v: vals[id]!, t: temps[id], x: extra[id] });
    setOpenId(id);
  };
  const cancelWindow = () => {
    if (openId && before) {
      setVals((y) => ({ ...y, [openId]: before.v }));
      setTemps((y) => ({ ...y, [openId]: before.t ?? "" }));
      setExtra((y) => ({ ...y, [openId]: before.x ?? {} }));
    }
    setOpenId(null);
  };
  /** Températures encore à relever : ni les produits déjà mesurés, ni ceux qui ne sont pas arrivés. */
  const toMeasure = haccp ? stillToMeasure(lines, vals, temps) : [];
  const measured = haccp ? lines.filter((l) => temps[l.id]?.trim()).length : 0;
  const cold = toMeasure.filter((l) => !l.temp!.doubt);
  const unsure = toMeasure.filter((l) => l.temp!.doubt);
  /** Surgelés et glaces : la valeur saisie est négative (clavier du téléphone sans signe moins). */
  const signedTemp = (l: (typeof lines)[number], v: string) => {
    const t = v.replace(",", ".").trim();
    return !t ? null : /^[+-]/.test(t) || !l.temp || Number(l.temp.max) >= 0 ? t : `-${t}`;
  };
  const tooWarm = (l: (typeof lines)[number]) => {
    const t = signedTemp(l, temps[l.id] ?? "");
    return t !== null && l.temp && /^[+-]?\d+(\.\d+)?$/.test(t) && Number(t) > Number(l.temp.max);
  };
  return {
    offline,
    s,
    a,
    p,
    setDraftSeen,
    draftKey,
    aSubmit,
    lines,
    vals,
    setVals,
    sentQ,
    sentP,
    total,
    totals,
    anyGap,
    missingLines,
    backorder,
    setBackorder,
    backorderDate,
    setBackorderDate,
    visual,
    setVisual,
    temps,
    setTemps,
    extra,
    setExtra,
    done,
    setDone,
    setOpenId,
    found,
    keepDraft,
    openLine,
    openWindow,
    cancelWindow,
    measured,
    cold,
    unsure,
    signedTemp,
    tooWarm,
  };
}

export type Reception = ReturnType<typeof useReception>;
export type ReceptionLine = Reception["lines"][number];
