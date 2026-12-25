"use client";
/**
 * Lignes d'une longue liste préparées par le serveur (audit 360°, chantier 10, tour 24). Le HTML ne porte que les `first`
 * premières ; les autres, déjà reçues avec la page, s'écrivent juste après l'ouverture. Rien n'est retiré ni redemandé.
 * Chaque ligne partait deux fois (le HTML, puis les données de la page) : une seule fois suffit pour celles du bas.
 * Se place directement dans le `<tbody>` ou le `<ul>` ; pas dans un `PhoneTable`, qui lit lui-même ses lignes.
 */
import { useEffect, useRef, type ReactNode } from "react";
import { useStaged } from "@/components/ui/use-staged";

export function StagedRows({
  rows,
  first = 30,
  step = 120,
}: {
  rows: readonly ReactNode[];
  first?: number;
  step?: number;
}) {
  const n = useStaged(rows.length, first, step);
  // Lien vers une ligne pas encore écrite (« #hausse-… ») : la page descend jusqu'à elle dès qu'elle arrive.
  const target = useRef<string | null>(null);
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (id && !document.getElementById(id)) target.current = id;
  }, []);
  useEffect(() => {
    const el = target.current && document.getElementById(target.current);
    if (!el) return;
    target.current = null;
    el.scrollIntoView();
  }, [n]);
  return n < rows.length ? rows.slice(0, n) : rows;
}
