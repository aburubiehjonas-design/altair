"use client";

import { closeNames, searchRank } from "@/lib/purchasing/product-search";

import { startTransition, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useChanged } from "@/lib/react/use-changed";

import { estUnRetour } from "@/lib/web/retour-arriere";
import { useRetrouve } from "@/lib/web/retrouve";

import { familyIcon } from "@/lib/purchasing/product-images";

import { petitEcran, useDuServeur } from "@/components/ui/du-serveur";
import { apresImage } from "@/lib/web/apres-image";
import { type CatalogItem, FIRST, PAGE } from "./commun";
/** La liste des produits : recherche, filtres, pages et dessin par morceaux. */
export function useListeProduits({
  items,
  families,
  familyImages,
  favs,
  recherche = "",
}: {
  items: CatalogItem[];
  families: string[];
  familyImages?: Readonly<Record<string, string>>;
  favs: string[];
  /** Recherche déjà remplie à l'ouverture. */
  recherche?: string;
}) {
  const [q, setQ] = useState(recherche);
  const [filter, setFilter] = useRetrouve<string>("famille", "tout");
  const [favOnly, setFavOnly] = useRetrouve("favoris", false);
  const [onlySup, setOnlySup] = useState<string[]>([]);
  // Rapidité (v0.257) : la recherche ne bloque plus la frappe, la liste filtrée n'est recalculée que si un filtre change
  // (plus à chaque « + »), et seuls les premiers produits sont dessinés, la suite arrive en faisant défiler.
  const dq = useDeferredValue(q);
  const favSet = useMemo(() => new Set(favs), [favs]);
  // Recherche au fil de la frappe (v0.420) : seuls les produits dont un mot commence par la saisie restent, le nom qui commence par elle d'abord.
  // Rien trouvé : les noms les plus proches (« mozarella »), annoncés comme tels.
  const close = useMemo(() => {
    const t = dq.trim();
    if (!t || items.some((it) => searchRank(it.name, it.family, t) !== null)) return null;
    return closeNames(
      items.map((it) => it.name),
      t,
    );
  }, [items, dq]);
  const base = useMemo(() => {
    const t = dq.trim();
    const kept = items
      .map((it) => ({ it, r: close ? (close.has(it.name) ? 0 : null) : t ? searchRank(it.name, it.family, t) : 0 }))
      .filter(
        ({ it, r }) =>
          r !== null &&
          (!onlySup.length || it.offers.some((o) => onlySup.includes(o.supplierId))) &&
          (!favOnly || favSet.has(it.itemId)),
      );
    if (t) kept.sort((a, b) => a.r! - b.r!);
    return kept.map((k) => k.it);
  }, [items, onlySup, dq, favOnly, favSet, close]);
  // Catégorie touchée (v0.666) : la pastille change tout de suite, la liste suit juste après sans bloquer le doigt.
  const df = useDeferredValue(filter);
  const shown = useMemo(
    () =>
      base.filter((it) => {
        if (df === "proposes") return !!it.suggested;
        if (df === "carte") return it.dishes.length > 0;
        if (df !== "tout") return it.family === df;
        return true;
      }),
    [base, df],
  );

  const chips = useMemo<{ key: string; label: string; count?: number; image?: string }[]>(() => {
    const perFamily = new Map<string, number>();
    for (const i of base) if (i.family) perFamily.set(i.family, (perFamily.get(i.family) ?? 0) + 1);
    return [
      { key: "tout", label: "Tous", count: base.length },
      ...(items.some((i) => i.suggested)
        ? [{ key: "proposes", label: "Proposés", count: base.filter((i) => i.suggested).length }]
        : []),
      ...(items.some((i) => i.dishes.length)
        ? [{ key: "carte", label: "Sur la carte", count: base.filter((i) => i.dishes.length).length }]
        : []),
      ...families.map((f) => ({
        key: f,
        label: f,
        image: familyImages?.[f] ?? familyIcon(f),
        count: perFamily.get(f) ?? 0,
      })),
    ];
  }, [base, items, families, familyImages]);
  // Pages de 50 produits (demande du porteur, 07/12) : catégorie choisie, puis Précédent · n / N · Suivant.
  const [page, setPage] = useRetrouve("page", 1);
  // « Tout afficher » (v0.315, demande du porteur du 10/12/2026) : tous les produits de la catégorie choisie d'un coup.
  const [showAll, setShowAll] = useRetrouve("tout", false);
  // « Tout afficher » par morceaux (v0.666) : les 50 premiers produits tout de suite, puis 150 de plus à chaque image, en
  // arrière-plan (transition) : 900 produits d'un coup bloquaient un téléphone lent ~1,4 s sans rien afficher.
  const [drawn, setDrawn] = useState(() => (estUnRetour() ? Infinity : PAGE));
  // Ouverture de Commander (v0.677) : le premier dessin ne fait que les 12 premiers produits (l'écran d'un téléphone en montre
  // 5), la suite de la page arrive juste après, en arrière-plan. Avant : 50 lignes créées et mises en page avant le premier
  // affichage, ~0,3 s de plus qu'une autre page sur un téléphone lent.
  // Au retour en arrière, toute la page tout de suite : avec 12 lignes seulement, le navigateur ne pouvait pas rendre la place.
  const [opened, setOpened] = useState(estUnRetour);
  useEffect(() => (opened ? undefined : apresImage(() => startTransition(() => setOpened(true)))), [opened]);
  // Au téléphone, six produits remplissent l'écran : les autres arrivent dès que la page est affichée.
  const duServeur = useDuServeur();
  const [debut] = useState(() => (!duServeur && petitEcran() ? FIRST / 2 : FIRST));
  if (useChanged(`${showAll}|${dq}|${df}|${onlySup}|${favOnly}`)) setDrawn(PAGE);
  useEffect(() => {
    if (!showAll || drawn >= shown.length) return;
    const id = requestAnimationFrame(() => startTransition(() => setDrawn((d) => d + 150)));
    return () => cancelAnimationFrame(id);
  }, [showAll, drawn, shown.length]);
  // Nouvelle recherche ou nouveau filtre : retour à la page 1.
  if (useChanged(`${dq}|${df}|${onlySup}|${favOnly}`)) setPage(1);
  const pages = Math.max(1, Math.ceil(shown.length / PAGE));
  const current = Math.min(page, pages);
  const top = useRef<HTMLParagraphElement>(null);
  const goPage = (n: number) => {
    setPage(n);
    requestAnimationFrame(() => top.current?.scrollIntoView({ block: "start" }));
  };
  const sections = useMemo(() => {
    // Sections dans l'ordre des catégories du restaurant (v0.356).
    const rank = (f: string) => {
      const i = families.indexOf(f);
      return i < 0 ? families.length : i;
    };
    const m = new Map<string, CatalogItem[]>();
    for (const it of shown) {
      const k = it.family ?? "Autres produits";
      const l = m.get(k);
      if (l) l.push(it);
      else m.set(k, [it]);
    }
    const all = [...m]
      .map(([family, list]) => ({ family, items: list, total: list.length }))
      .sort(
        (a, b) =>
          (a.family === "Autres produits" ? 1 : 0) - (b.family === "Autres produits" ? 1 : 0) ||
          rank(a.family) - rank(b.family) ||
          a.family.localeCompare(b.family, "fr"),
      );
    let skip = showAll ? 0 : (current - 1) * PAGE,
      left = Math.min(showAll ? drawn : PAGE, opened ? Infinity : debut);
    const out: typeof all = [];
    for (const sec of all) {
      if (left <= 0) break;
      if (skip >= sec.items.length) {
        skip -= sec.items.length;
        continue;
      }
      const part = sec.items.slice(skip, skip + left);
      skip = 0;
      left -= part.length;
      out.push({ ...sec, items: part });
    }
    return out;
  }, [shown, current, showAll, drawn, opened, debut, families]);

  return {
    q,
    setQ,
    closeTo: close && shown.length ? dq : null,
    filter,
    setFilter,
    favOnly,
    setFavOnly,
    onlySup,
    setOnlySup,
    favSet,
    chips,
    shown,
    sections,
    showAll,
    setShowAll,
    pages,
    current,
    top,
    goPage,
  };
}
export type ListeProduits = ReturnType<typeof useListeProduits>;
