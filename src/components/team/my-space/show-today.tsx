"use client";
import { useEffect, useRef } from "react";

/**
 * Tableau plus large que le téléphone : il s'ouvre sur la colonne d'aujourd'hui (`data-today`), juste après la colonne des
 * noms, au lieu du lundi. Rien ne bouge si tout tient à l'écran ou si aujourd'hui n'est pas dans la semaine.
 */
export function ShowToday({ week }: { week: string }) {
  const mark = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const box = mark.current?.closest<HTMLElement>("[role=region]");
    if (!box) return;
    const day = box.querySelector<HTMLElement>("[data-today]");
    const names = box.querySelector<HTMLElement>("th");
    box.scrollLeft = day && names ? day.offsetLeft - names.offsetWidth : 0;
  }, [week]);
  return <span ref={mark} hidden />;
}
