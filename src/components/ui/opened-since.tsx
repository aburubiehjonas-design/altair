"use client";
import { useEffect, useRef, type RefObject } from "react";
import { REPONSE_RECUE } from "@/lib/web/coupure-reseau";
import { OUVERTE_LE } from "@/lib/web/cle-saisie";

/**
 * À poser dans le formulaire d'une fiche existante : envoie le temps passé depuis son ouverture, pour prévenir si une autre
 * personne l'a modifiée entre-temps (`changedByOther`). Une durée, pas une heure : l'horloge de l'appareil peut être fausse.
 * Le compte ne repart qu'une fois la réponse du serveur reçue : un envoi coupé par le réseau n'use pas l'avertissement.
 * `loadedAt` (voir `useLoadedAt`) : pour un formulaire ouvert après l'affichage de la page, compte depuis l'arrivée des données.
 */
export function OpenedSince({ loadedAt }: { loadedAt?: RefObject<number> }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const input = ref.current;
    const form = input?.form;
    if (!input || !form) return;
    let since = loadedAt?.current || Date.now();
    let sentAt = since;
    // Gardée à part : React vide le champ après l'envoi.
    let sent = "";
    const dater = (at: number) => {
      since = at;
      input.dataset.ouvertLe = String(at);
    };
    dater(since);
    // Saisie retrouvée après un détour (`saisie-gardee.ts`) : elle date de la première ouverture, pas du retour.
    const retrouvee = (e: Event) => {
      const at = Number((e as CustomEvent<unknown>).detail);
      if (at > 0 && at < since) dater(at);
    };
    const stamp = () => {
      sentAt = Date.now();
      sent = String(Math.max(0, sentAt - since));
      input.value = sent;
    };
    const answered = (e: Event) => {
      if ((e as CustomEvent<unknown>).detail === sent) dater(sentAt);
    };
    form.addEventListener("submit", stamp, true);
    form.addEventListener(OUVERTE_LE, retrouvee);
    window.addEventListener(REPONSE_RECUE, answered);
    return () => {
      form.removeEventListener("submit", stamp, true);
      form.removeEventListener(OUVERTE_LE, retrouvee);
      window.removeEventListener(REPONSE_RECUE, answered);
    };
  }, [loadedAt]);
  return <input ref={ref} type="hidden" name="ouvertDepuis" defaultValue="" />;
}

/** Heure à laquelle `data` (props venues du serveur) est arrivée sur la page : ce que le formulaire va reprendre date de là. */
export function useLoadedAt(data: unknown): RefObject<number> {
  const at = useRef(0);
  useEffect(() => {
    at.current = Date.now();
  }, [data]);
  return at;
}
