"use client";
import { useEffect, useRef } from "react";

/**
 * À poser dans le formulaire d'une fiche existante : envoie le temps passé depuis son ouverture, pour prévenir si une autre
 * personne l'a modifiée entre-temps (`changedByOther`). Une durée, pas une heure : l'horloge de l'appareil peut être fausse.
 */
export function OpenedSince() {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const input = ref.current;
    const form = input?.form;
    if (!input || !form) return;
    let since = Date.now();
    const stamp = () => {
      input.value = String(Math.max(0, Date.now() - since));
      since = Date.now();
    };
    form.addEventListener("submit", stamp, true);
    return () => form.removeEventListener("submit", stamp, true);
  }, []);
  return <input ref={ref} type="hidden" name="ouvertDepuis" defaultValue="" />;
}
