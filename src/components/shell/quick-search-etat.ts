"use client";
/** Recherche rapide : saisie, envoi différé, choix aux flèches et ouverture des fenêtres. */
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState, useTransition } from "react";
import { quickSearchAction } from "@/app/(app)/recherche/actions";
import { useLatest } from "@/lib/react/use-latest";
import { latestOnly } from "@/lib/react/latest-only";
import { useStored } from "@/lib/react/use-stored";
import { fermerFenetre, ouvrirFenetre } from "@/lib/web/fermer-fenetre";
import type { NavCategory } from "@/lib/shell/categories";
import { type QuickPage } from "@/lib/shell/quick";
import type { SearchGroup } from "@/lib/services/core/search";
import { quickNotice, quickRows, type Found, type Row } from "./quick-search-lignes";

/** Fenêtre demandée ; `n` change à chaque demande (rouvrir la même fenêtre). */
export type QuickAsk = { kind: "search" | "help"; n: number };

export type QuickSearchProps = {
  ask: QuickAsk;
  /** Rend les lettres tapées pendant l'ouverture ; `null` si la personne a fait Échap entre-temps. */
  takeEarly: () => string | null;
  pages: QuickPage[];
  storageKey: string;
  categories: NavCategory[];
  ctrl: string;
};

export type RechercheRapide = ReturnType<typeof useRechercheRapide>;

export function useRechercheRapide({
  ask,
  takeEarly,
  pages,
  storageKey,
}: Pick<QuickSearchProps, "ask" | "takeEarly" | "pages" | "storageKey">) {
  const router = useRouter();
  const path = usePathname();
  const dialog = useRef<HTMLDialogElement>(null);
  const help = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Found>({
    q: "",
    groups: [],
    failed: false,
  });
  /** Ligne choisie aux flèches ou à la souris, par son nom : les résultats qui arrivent ne changent pas le choix. */
  const [active, setActive] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const listId = useId();

  const recent = useStored(storageKey);
  const rows = useMemo<Row[]>(() => quickRows(query, found, pages, recent), [query, found, pages, recent]);
  const current = Math.max(
    rows.findIndex((r) => r.id === active),
    0,
  );
  const answered = query.trim().length >= 2 && found.q === query.trim();
  const notice = quickNotice(answered, found, rows);

  const [search] = useState(() =>
    latestOnly(async (q: string) => {
      const r = await quickSearchAction(q).catch(() => ({
        groups: [] as SearchGroup[],
        incomplete: true,
        expired: false,
        suggestion: null,
        answer: null,
        rule: null,
        ask: false,
        emergency: null,
      }));
      setFound({
        q,
        groups: r.groups,
        failed: r.incomplete,
        expired: r.expired,
        suggestion: r.suggestion,
        answer: r.answer,
        rule: r.rule,
        ask: r.ask,
        emergency: r.emergency,
      });
    }),
  );
  const onQuery = (v: string) => {
    setQuery(v);
    setActive(null);
    if (timer.current) clearTimeout(timer.current);
    const q = v.trim();
    if (q.length < 2) return;
    timer.current = setTimeout(() => startTransition(() => search(q)), 200);
  };
  const early = useLatest({ takeEarly, onQuery });
  useEffect(() => {
    if (ask.kind === "help") {
      ouvrirFenetre(help.current);
      return;
    }
    help.current?.close();
    const typed = early.current.takeEarly();
    if (typed === null) return;
    // Écrit dans le champ avant de l'ouvrir : la lettre suivante s'ajoute, sans attendre le prochain affichage.
    if (typed && input.current) input.current.value = typed;
    ouvrirFenetre(dialog.current);
    if (typed) early.current.onQuery(typed);
    else input.current?.select();
  }, [ask, early]);
  const go = (href: string) => {
    fermerFenetre(dialog.current);
    router.push(href);
  };

  /** La ligne choisie aux flèches reste visible quand la liste défile. */
  const move = (i: number) => {
    const row = rows[i];
    setActive(row?.id ?? null);
    if (row) document.getElementById(`${listId}-${row.id}`)?.scrollIntoView({ block: "nearest" });
  };
  const onListKey = (e: React.KeyboardEvent) => {
    // Entrée valide d'abord le mot en cours de composition (clavier chinois, japonais).
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      move((current + 1) % Math.max(rows.length, 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      move((current - 1 + rows.length) % Math.max(rows.length, 1));
    } else if (e.key === "Enter") {
      const row = rows[current];
      if (row) {
        e.preventDefault();
        go(row.href);
      }
    }
  };
  /** Même recherche, relancée après une panne. */
  const retenter = () => startTransition(() => search(query.trim()));

  return {
    path,
    dialog,
    help,
    input,
    query,
    found,
    setActive,
    pending,
    listId,
    rows,
    current,
    answered,
    notice,
    onQuery,
    go,
    onListKey,
    retenter,
  };
}
