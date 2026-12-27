"use client";
/** Carte d'avis à l'écran : messages, annulation et enregistrements l'un après l'autre. */
import { useRef, useState, useTransition } from "react";
import {
  applyCardMessage,
  reporterChangements,
  type CardDefaults,
  type CardFormat,
  type ReviewCard,
} from "@/lib/reputation/review-card";
import { estCoupureReseau, selonPanne } from "@/lib/web/coupure-reseau";
import { saveReviewCardAction } from "./actions";

type Msg = { from: "moi" | "altair"; text: string; undo?: { avant: ReviewCard; apres: ReviewCard } };

export function useCarte({
  establishmentId,
  initial,
  defaults,
  canManage,
}: {
  establishmentId: string;
  initial: ReviewCard;
  defaults: CardDefaults;
  canManage: boolean;
}) {
  const [card, setCard] = useState(initial);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, start] = useTransition();
  const list = useRef<HTMLDivElement>(null);

  /** Carte à l'écran, dernière carte enregistrée, et enregistrements l'un après l'autre. */
  const shown = useRef(initial);
  const saved = useRef(initial);
  const queue = useRef<Promise<void>>(Promise.resolve());

  const save = (next: ReviewCard) => {
    setCard(next);
    shown.current = next;
    if (!canManage) return;
    start(async () => {
      const previous = queue.current;
      let done = () => {};
      queue.current = new Promise<void>((r) => (done = r));
      await previous;
      try {
        const r = await saveReviewCardAction(establishmentId, next, saved.current);
        if (!r.ok) return setError(r.message);
        setError(null);
        saved.current = next;
        // Aucun changement depuis l'envoi : la carte affichée reprend aussi ceux qu'un collègue a faits.
        if (shown.current === next) {
          saved.current = shown.current = r.card;
          setCard(r.card);
        }
      } catch (e) {
        // Coupure de réseau : la carte modifiée reste à l'écran, à renvoyer une fois le réseau revenu.
        if (estCoupureReseau(e))
          return setError(
            selonPanne(e, "Pas de connexion : ce changement n'est pas enregistré. Vérifiez le réseau, puis réessayez."),
          );
        throw e;
      } finally {
        done();
      }
    });
  };
  const send = (raw: string) => {
    const m = raw.trim();
    if (!m) return;
    const r = applyCardMessage(card, m, defaults);
    const changed = JSON.stringify(r.card) !== JSON.stringify(card);
    setMsgs((x) => [
      ...x,
      { from: "moi", text: m },
      {
        from: "altair",
        text: r.replies.join(" ") || "C'est déjà le cas.",
        ...(changed ? { undo: { avant: card, apres: r.card } } : {}),
      },
    ]);
    // Trop long : le texte reste dans la case, à raccourcir.
    setText(r.replies.some((x) => x.startsWith("Trop long")) ? raw : "");
    if (changed) save(r.card);
    setTimeout(() => list.current?.scrollTo({ top: list.current.scrollHeight }), 0);
  };
  /** Annule ce message seulement : les changements faits ensuite restent. */
  const undo = (i: number, u: { avant: ReviewCard; apres: ReviewCard }) => {
    setMsgs((x) => x.map((m, j) => (j === i ? { ...m, undo: undefined, text: `${m.text} (annulé)` } : m)));
    save(reporterChangements(card, u.apres, u.avant));
  };
  const setFormat = (f: CardFormat) =>
    save({ ...card, format: f, custom: f === "libre" ? (card.custom ?? { w: 90, h: 60 }) : card.custom });

  return { card, msgs, text, setText, error, saving, list, save, send, undo, setFormat };
}
export type EtatCarte = ReturnType<typeof useCarte>;
