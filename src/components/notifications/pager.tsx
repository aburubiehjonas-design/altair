"use client";
import { useEffect, useState } from "react";
import { Pager } from "@/components/ui/pager";
import { REMOVED } from "./live-count";

/**
 * Pages de la liste (C16-359). Chaque ligne supprimée fait remonter les suivantes : sans les compter, « Suivant » sautait
 * autant d'alertes, jamais montrées et toujours « non lues ». `moins` dit au serveur combien de lignes sont parties avant.
 */
export function NotificationPager({
  page,
  pages,
  base,
  less,
  total,
}: {
  page: number;
  pages: number;
  base: string;
  /** Lignes déjà supprimées avant cette page. */
  less: number;
  total: number;
}) {
  const [gone, setGone] = useState({ total, n: 0 });
  useEffect(() => {
    // Un signal par ligne, répétitions comprises. Page relue par le serveur (total changé) : elle repart de zéro.
    const one = () => setGone((g) => ({ total, n: (g.total === total ? g.n : 0) + 1 }));
    window.addEventListener(REMOVED, one);
    return () => window.removeEventListener(REMOVED, one);
  }, [total]);
  const here = gone.total === total ? gone.n : 0;
  const href = (p: number) => {
    const moins = p > page ? less + here : less;
    return p > 1 ? `${base}?page=${p}${moins ? `&moins=${moins}` : ""}` : base;
  };
  return <Pager page={page} pages={pages} href={href} />;
}
