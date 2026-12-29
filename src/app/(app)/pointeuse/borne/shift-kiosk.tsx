"use client";

import { useCallback, useMemo, useState } from "react";
import { useLatest } from "@/lib/react/use-latest";
import { serviceDay } from "@/lib/team/clock";
import type { KioskCard } from "@/lib/services/team/emargement";
import { kioskCards, withQueued } from "@/lib/team/borne";
import { type Board, type Flow } from "./borne-commun";
import { useSynchroBorne } from "./borne-synchro";
import { usePointageBorne } from "./borne-pointage";
import { ColonneGauche } from "./borne-gauche";
import { ShiftsDuJour } from "./borne-liste";
import { FenetrePointage, ResultatPointage } from "./borne-fenetre";

// RHP-03 (v0.596) + AP-12 : « Pas venu » (shift passé sans pointage, même avec un shift plus tard) compte avec les retards.
const missing = (c: { status: string; missed?: string | null }) =>
  c.status === "en_retard" || c.status === "absent" || (!!c.missed && c.status === "a_venir");

/**
 * Borne « shifts du jour » (v0.176) : à gauche l'heure, qui n'est pas encore arrivé et l'état de la connexion ;
 * à droite un shift par carte (tous / en retard), avec index alphabétique. Toucher sa carte ouvre le détail du shift,
 * puis : photo automatique (3, 2, 1) selon le réglage de l'établissement (jamais, au hasard ou à chaque pointage, v0.412)
 * et signature au doigt, et c'est pointé (pas de code, v0.176).
 */
export function ShiftKiosk({
  establishmentId,
  establishmentName,
  initial,
  version,
  device = false,
}: {
  establishmentId: string;
  establishmentName: string;
  initial: Board;
  /** Version d'ALTAIR de la page : la borne se recharge la nuit quand une nouvelle est en ligne. */
  version: string;
  /** Non lu : garde les anciennes actions servies par la page (voir compat.ts). */
  compat?: readonly unknown[];
  /** Tablette appairée (et non le navigateur d'un responsable). */
  device?: boolean;
}) {
  const gesteEtat = useState<Flow | null>(null);
  const flowOpen = useLatest(gesteEtat[0] !== null);
  const b = useSynchroBorne({ establishmentId, initial, version, device, flowOpen });
  const p = usePointageBorne(b, gesteEtat);
  const { board, queue, now } = b;
  // L'horloge avance chaque seconde ; les cartes ne changent qu'avec le tableau, la file ou le jour de service (tour 210).
  const today = now && serviceDay(now);
  const { stale, planned, others, notArrived } = useMemo(() => {
    // Rendu serveur : heure inconnue, le tableau vient d'être lu. Ensuite, un tableau d'un autre jour perd ses horaires.
    const { cards, stale } = today
      ? kioskCards(board.cards, board.day, queue, today)
      : { cards: withQueued(board.cards, queue), stale: false };
    const planned = cards.filter((c) => c.planned.length);
    return {
      stale,
      planned,
      others: cards.filter((c) => !c.planned.length),
      notArrived: planned.filter(missing),
    };
  }, [board, queue, today]);
  const ouvrirRef = useLatest(p.ouvrir);
  const ouvrir = useCallback((c: KioskCard) => ouvrirRef.current(c), [ouvrirRef]);
  return (
    <div className="grid min-w-0 grid-cols-1 gap-4 lg:h-[calc(100dvh-7rem)] lg:grid-cols-[minmax(300px,380px)_minmax(0,1fr)]">
      <ColonneGauche
        b={b}
        establishmentName={establishmentName}
        stale={stale}
        notArrived={notArrived}
        planned={planned}
      />
      <ShiftsDuJour planned={planned} others={others} notArrived={notArrived} missing={missing} ouvrir={ouvrir} />
      <ResultatPointage p={p} />
      <FenetrePointage p={p} now={now} photoMode={board.photoMode} />
    </div>
  );
}
