"use client";
import { useEffect, useState } from "react";
import { nombre } from "@/lib/format/nombre";

export const REMOVED = "altair:notifications-retirees";

/** Une ligne vient d'être supprimée, avec ses répétitions : la page n'est pas redessinée, son nombre doit suivre. */
export const tellRemoved = (n: number) => window.dispatchEvent(new CustomEvent(REMOVED, { detail: n }));

/** Nombre de notifications de la liste, moins celles retirées depuis l'affichage. */
export function LiveCount({ total }: { total: number }) {
  const [gone, setGone] = useState({ total, n: 0 });
  useEffect(() => {
    const less = (e: Event) =>
      setGone((g) => ({ total, n: (g.total === total ? g.n : 0) + Number((e as CustomEvent<number>).detail) }));
    window.addEventListener(REMOVED, less);
    return () => window.removeEventListener(REMOVED, less);
  }, [total]);
  // Page relue : le serveur compte déjà sans elles.
  return <>{nombre(Math.max(0, total - (gone.total === total ? gone.n : 0)))}</>;
}
