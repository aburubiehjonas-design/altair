"use client";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState, useTransition } from "react";
import { ArrowRight, Clock3, FileText, Keyboard, Search, X } from "lucide-react";
import { quickSearchAction } from "@/app/(app)/recherche/actions";
import { loginUrlFor } from "@/lib/auth/return-path";
import { useLatest } from "@/lib/react/use-latest";
import { latestOnly } from "@/lib/react/latest-only";
import { parseStringList, useStored } from "@/lib/react/use-stored";
import { fermerFenetre, ouvrirFenetre, surAnnulation } from "@/lib/web/fermer-fenetre";
import type { NavCategory } from "@/lib/shell/categories";
import { GO_KEYS, matchPages, recentPages, type QuickPage } from "@/lib/shell/quick";
import type { SearchGroup } from "@/lib/services/core/search";

type Row = {
  id: string;
  href: string;
  label: string;
  detail: string;
  section: string;
  kind: "page" | "recent" | "result" | "all";
};

/** Fenêtre demandée ; `n` change à chaque demande (rouvrir la même fenêtre). */
export type QuickAsk = { kind: "search" | "help"; n: number };

/** Fenêtres de recherche et d'aide des raccourcis, chargées à part par `QuickSearch` (quick-search.tsx) à leur première ouverture. */
export function QuickSearchDialogs({
  ask,
  takeEarly,
  pages,
  storageKey,
  categories,
  ctrl,
}: {
  ask: QuickAsk;
  /** Rend les lettres tapées pendant l'ouverture ; `null` si la personne a fait Échap entre-temps. */
  takeEarly: () => string | null;
  pages: QuickPage[];
  storageKey: string;
  categories: NavCategory[];
  ctrl: string;
}) {
  const router = useRouter();
  const path = usePathname();
  const dialog = useRef<HTMLDialogElement>(null);
  const help = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{
    q: string;
    groups: SearchGroup[];
    failed: boolean;
    expired?: boolean;
    suggestion?: string | null;
    answer?: string | null;
    ask?: boolean;
  }>({
    q: "",
    groups: [],
    failed: false,
  });
  /** Ligne choisie aux flèches ou à la souris, par son nom : les résultats qui arrivent ne changent pas le choix. */
  const [active, setActive] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const listId = useId();

  const recent = useStored(storageKey);
  const rows = useMemo<Row[]>(() => {
    const q = query.trim();
    if (!q)
      return recentPages(parseStringList(recent), pages, 6).map((p) => ({
        id: `r-${p.href}`,
        href: p.href,
        label: p.label,
        detail: p.group === p.label ? "" : p.group,
        section: "Vos pages",
        kind: "recent",
      }));
    const out: Row[] = matchPages(pages, q).map((p) => ({
      id: `p-${p.href}`,
      href: p.href,
      label: p.label,
      detail: p.group,
      section: "Pages",
      kind: "page",
    }));
    // « Combien ai-je vendu hier » : comme sur la page Recherche, IA.LTAIR donne le chiffre.
    if (found.q === q && found.ask)
      out.unshift({
        id: "question",
        href: `/ialtair?q=${encodeURIComponent(q)}`,
        label: "Poser cette question à IA.LTAIR",
        detail: "",
        section: "",
        kind: "all",
      });
    if (found.q === q && found.suggestion)
      out.push({
        id: "suggestion",
        href: `/recherche?q=${encodeURIComponent(found.suggestion)}`,
        label: `Vouliez-vous dire « ${found.suggestion} » ?`,
        detail: "",
        section: "",
        kind: "all",
      });
    if (found.q === q)
      for (const g of found.groups)
        for (const it of g.items) {
          if (g.key === "pages" && out.some((r) => r.href.split("?")[0] === it.href.split("?")[0])) continue;
          // Un réglage garde son onglet (« ?onglet=employeur ») : seule la même adresse exacte est une répétition.
          if (g.key === "reglages" && out.some((r) => r.href === it.href)) continue;
          out.push({
            id: `${g.key}-${it.id}`,
            href: it.href,
            label: it.title,
            detail: it.detail,
            section: g.label,
            kind: "result",
          });
        }
    if (q.length >= 2)
      out.push({
        id: "all",
        href: `/recherche?q=${encodeURIComponent(q)}`,
        // Rien trouvé : la page Recherche montre alors les rubriques du menu.
        label: found.q === q && !out.length ? "Voir les rubriques du menu" : `Tous les résultats pour « ${q} »`,
        detail: "",
        section: "",
        kind: "all",
      });
    return out;
  }, [query, found, pages, recent]);
  const current = Math.max(
    rows.findIndex((r) => r.id === active),
    0,
  );
  // Réponse arrivée pour ce qui est tapé : panne ou coupure dite, liste vide dite (jamais une liste vide sans explication).
  const answered = query.trim().length >= 2 && found.q === query.trim();
  const notice = !answered
    ? null
    : found.expired
      ? "Votre session est terminée. Reconnectez-vous pour chercher."
      : found.failed
        ? "Une partie de la recherche n'a pas répondu. Vérifiez le réseau, puis réessayez."
        : found.answer
          ? found.answer
          : rows.every((r) => r.kind === "all")
            ? "Aucun résultat. Vérifiez l'orthographe ou essayez une partie du nom."
            : null;

  const [search] = useState(() =>
    latestOnly(async (q: string) => {
      const r = await quickSearchAction(q).catch(() => ({
        groups: [] as SearchGroup[],
        incomplete: true,
        expired: false,
        suggestion: null,
        answer: null,
        ask: false,
      }));
      setFound({
        q,
        groups: r.groups,
        failed: r.incomplete,
        expired: r.expired,
        suggestion: r.suggestion,
        answer: r.answer,
        ask: r.ask,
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

  const retry = "inline-flex min-h-11 items-center text-sm font-semibold text-accent";
  const box =
    "m-auto rounded-3xl border border-border bg-surface p-0 text-fg shadow-float backdrop:bg-fg/30 backdrop:backdrop-blur-sm";
  return (
    <>
      <dialog
        ref={dialog}
        aria-label="Rechercher"
        data-quick-search
        onCancel={surAnnulation}
        className={`${box} mt-[12vh] w-[min(640px,calc(100vw-2rem))] [@media(max-height:500px)]:mt-2`}
        onClick={(e) => {
          if (e.target === dialog.current) fermerFenetre(dialog.current);
        }}
      >
        <div className="flex items-center gap-2 border-b border-border px-4">
          <Search aria-hidden className="h-5 w-5 shrink-0 text-muted" />
          <input
            ref={input}
            type="text"
            enterKeyHint="search"
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            onKeyDown={onListKey}
            autoComplete="off"
            spellCheck={false}
            role="combobox"
            aria-expanded={rows.length > 0}
            aria-controls={listId}
            aria-activedescendant={rows[current] ? `${listId}-${rows[current]!.id}` : undefined}
            aria-autocomplete="list"
            placeholder="Page, salarié, produit…"
            aria-label="Rechercher"
            maxLength={60}
            className="h-14 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted focus:shadow-none! focus-visible:outline-none"
          />
          {pending && (
            <span className="text-xs text-muted" role="status">
              Recherche…
            </span>
          )}
          <button
            type="button"
            onClick={() => fermerFenetre(dialog.current)}
            aria-label="Fermer"
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full hover:bg-surface-2"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
        <p
          role="status"
          data-quick-notice
          className={
            notice
              ? `px-5 pt-3 text-sm ${found.failed || found.expired ? "font-medium text-danger" : "text-muted"}`
              : "sr-only"
          }
        >
          {notice}
        </p>
        {answered && (found.failed || found.expired) && (
          <p className="px-5 pt-1">
            {found.expired ? (
              // Vraie navigation : la connexion ramène ensuite à la page où l'on était.
              <a href={loginUrlFor(path)} data-quick-retry className={retry}>
                Se reconnecter
              </a>
            ) : (
              <button
                type="button"
                data-quick-retry
                disabled={pending}
                className={retry}
                onClick={() => startTransition(() => search(query.trim()))}
              >
                Réessayer
              </button>
            )}
          </p>
        )}
        <ul
          id={listId}
          role="listbox"
          aria-label="Résultats"
          className="max-h-[min(60vh,calc(100dvh-10rem))] overflow-y-auto p-2"
          data-quick-results
        >
          {rows.length === 0 && (
            <li className="px-3 py-6 text-center text-sm text-muted" role="presentation">
              {query.trim()
                ? pending
                  ? "Recherche…"
                  : "Aucun résultat."
                : "Tapez le nom d'une page, d'un salarié, d'un fournisseur, d'un produit ou d'une fiche."}
            </li>
          )}
          {rows.map((row, i) => {
            const head = row.section && row.section !== rows[i - 1]?.section ? row.section : null;
            const Icon = row.kind === "recent" ? Clock3 : row.kind === "all" ? ArrowRight : FileText;
            return (
              <li key={row.id} role="presentation">
                {head && (
                  <p
                    className="px-3 pb-1 pt-3 text-xs font-bold uppercase tracking-[0.08em] text-muted"
                    role="presentation"
                  >
                    {head}
                  </p>
                )}
                <a
                  id={`${listId}-${row.id}`}
                  role="option"
                  aria-selected={i === current}
                  href={row.href}
                  data-quick-row={row.kind}
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
                    e.preventDefault();
                    go(row.href);
                  }}
                  onMouseMove={() => {
                    if (i !== current) setActive(row.id);
                  }}
                  className={`flex min-h-11 items-center gap-3 rounded-xl px-3 py-2 ${i === current ? "bg-surface-2" : ""}`}
                >
                  <Icon aria-hidden className="h-4 w-4 shrink-0 text-muted" />
                  <span className="min-w-0 flex-1">
                    <span
                      className={`block truncate text-sm ${row.kind === "all" ? "font-semibold text-accent" : "font-medium"}`}
                    >
                      {row.label}
                    </span>
                    {row.detail && <span className="block truncate text-xs text-muted">{row.detail}</span>}
                  </span>
                </a>
              </li>
            );
          })}
        </ul>
        <p className="hidden items-center gap-3 border-t border-border px-4 py-2.5 text-xs text-muted sm:flex">
          <span>↑ ↓ pour choisir · Entrée pour ouvrir · Échap pour fermer</span>
          <button
            type="button"
            className="ml-auto inline-flex min-h-6 items-center gap-1 font-medium hover:text-fg"
            onClick={() => {
              dialog.current?.close();
              ouvrirFenetre(help.current);
            }}
          >
            <Keyboard className="h-3.5 w-3.5" aria-hidden />
            Raccourcis
          </button>
        </p>
      </dialog>

      <dialog
        ref={help}
        aria-label="Raccourcis clavier"
        data-shortcuts-help
        onCancel={surAnnulation}
        className={`${box} w-[min(460px,calc(100vw-2rem))]`}
        onClick={(e) => {
          if (e.target === help.current) fermerFenetre(help.current);
        }}
      >
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <h2 className="text-lg font-bold">Raccourcis clavier</h2>
          <button
            type="button"
            onClick={() => fermerFenetre(help.current)}
            aria-label="Fermer"
            className="grid h-10 w-10 place-items-center rounded-full hover:bg-surface-2"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 px-5 py-4 text-sm">
          {[
            [`${ctrl} ou /`, "Rechercher"],
            ["N", "Nouveau (le bouton « Nouveau… » de la page)"],
            ...GO_KEYS.filter((k) => k.code === "accueil" || categories.some((c) => c.code === k.code)).map((k) => [
              `G puis ${k.key.toUpperCase()}`,
              k.label,
            ]),
            ["?", "Cette aide"],
            ["Échap", "Fermer une fenêtre"],
          ].map(([k, v]) => (
            <div key={k} className="contents">
              <dt>
                <kbd className="rounded-md border border-border bg-surface-2 px-1.5 py-0.5 font-mono text-xs">{k}</kbd>
              </dt>
              <dd className="text-muted">{v}</dd>
            </div>
          ))}
        </dl>
        <p className="border-t border-border px-5 py-3 text-xs text-muted">
          Facultatifs, à l&apos;ordinateur seulement ; inactifs pendant la saisie dans un champ.
        </p>
      </dialog>
    </>
  );
}
