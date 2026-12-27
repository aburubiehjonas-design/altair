"use client";
/** État de la réservation en ligne : jour, couverts, heures libres, prochaine date et envoi. */
import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { useChanged } from "@/lib/react/use-changed";
import { estCoupureReseau, sansCoupure } from "@/lib/web/coupure-reseau";
import { bookAction, nextDayAction, timesAction, type BookState } from "./actions";

export type InfoReservation = {
  restaurant: string;
  maxCovers: number;
  firstDay: string;
  lastDay: string;
  autoConfirm: boolean;
  whatsapp?: string | null;
  mails: boolean;
};

/** Ce que le formulaire a vraiment envoyé : l'accusé le reprend, même si la date a changé à l'écran pendant l'envoi (C12-296). */
type EtatReservation = BookState & { envoye?: { day: string; time: string; covers: number } };
const envoyer = sansCoupure(bookAction);
const reserver = async (s: EtatReservation, f: FormData): Promise<EtatReservation> => ({
  ...(await envoyer(s, f)),
  envoye: { day: String(f.get("day")), time: String(f.get("time")), covers: Number(f.get("covers")) },
});

export function useReservation(token: string, info: InfoReservation) {
  const [day, setDay] = useState(info.firstDay);
  const [covers, setCovers] = useState(Math.min(2, info.maxCovers));
  const [times, setTimes] = useState<{ time: string; service: string }[] | null>(null);
  const [time, setTime] = useState("");
  const [loading, start] = useTransition();
  const [offline, setOffline] = useState<false | "coupure" | "panne">(false);
  const [attempt, setAttempt] = useState(0);
  /** Coordonnées affichées dès la première heure choisie, puis gardées : changer de date ne les efface plus. */
  const [opened, setOpened] = useState(false);
  const [searching, search] = useTransition();
  const [noNext, setNoNext] = useState<string | null>(null);
  const [state, action, pending] = useActionState<EtatReservation, FormData>(reserver, {
    status: "idle",
    message: null,
  });
  const actionSubmit = useKeptSubmit(state, action);
  // Autre jour ou autre nombre de couverts : l'heure choisie n'est plus valable.
  if (useChanged(`${day}|${covers}`)) {
    setTime("");
    setNoNext(null);
  }
  /** Choix affiché : une recherche lancée pour un autre choix ne le remplace plus (C12-297). */
  const choix = useRef("");
  useEffect(() => {
    choix.current = `${day}|${covers}`;
  }, [day, covers]);
  useEffect(() => {
    if (state.status === "done") return;
    start(async () => {
      try {
        const free = await timesAction(token, day, covers);
        if (!free) {
          setOffline("panne");
          setTimes([]);
          return;
        }
        setTimes(free);
        setTime((t) => (free.some((x) => x.time === t) ? t : ""));
        setOffline(false);
      } catch (e) {
        // Coupure de réseau : on le dit au lieu d'une page d'erreur ; le choix du jour et des couverts reste.
        if (!estCoupureReseau(e)) throw e;
        setOffline("coupure");
        setTimes([]);
      }
    });
    // Refus (heure prise entre-temps) : les heures sont relues, celles qui ne sont plus libres disparaissent.
  }, [token, day, covers, state, attempt]);
  /** Prochaine date libre, demandée quand le jour choisi est complet ou fermé. */
  const chercher = () =>
    search(async () => {
      try {
        const next = await nextDayAction(token, day, covers);
        if (choix.current !== `${day}|${covers}`) return;
        if (next.day) setDay(next.day);
        else setNoNext(next.refus ?? "Rien de libre dans le mois qui suit : appelez le restaurant.");
      } catch (e) {
        if (!estCoupureReseau(e)) throw e;
        setOffline("coupure");
      }
    });
  const choisir = (t: string) => {
    setTime(t);
    setOpened(true);
  };
  return {
    day,
    setDay,
    covers,
    setCovers,
    times,
    time,
    loading,
    offline,
    reessayer: () => setAttempt((n) => n + 1),
    opened,
    searching,
    noNext,
    chercher,
    choisir,
    state,
    action,
    pending,
    actionSubmit,
  };
}
export type Reservation = ReturnType<typeof useReservation>;
