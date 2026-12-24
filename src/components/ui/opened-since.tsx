"use client";
import { useEffect, useRef, type RefObject } from "react";

/**
 * À poser dans le formulaire d'une fiche existante : envoie le temps passé depuis son ouverture, pour prévenir si une autre
 * personne l'a modifiée entre-temps (`changedByOther`). Une durée, pas une heure : l'horloge de l'appareil peut être fausse.
 * `loadedAt` (voir `useLoadedAt`) : pour un formulaire ouvert après l'affichage de la page, compte depuis l'arrivée des données.
 */
export function OpenedSince({ loadedAt }: { loadedAt?: RefObject<number> }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const input = ref.current;
    const form = input?.form;
    if (!input || !form) return;
    let since = loadedAt?.current || Date.now();
    const stamp = () => {
      input.value = String(Math.max(0, Date.now() - since));
      since = Date.now();
    };
    form.addEventListener("submit", stamp, true);
    return () => form.removeEventListener("submit", stamp, true);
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
