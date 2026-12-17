"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
} from "react";
import { ArrowRight, Clock3, FileText, Keyboard, Search, X } from "lucide-react";
import { quickSearchAction } from "@/app/(app)/recherche/actions";
import { useClientValue } from "@/lib/react/use-client-value";
import { useLatest } from "@/lib/react/use-latest";
import { parseStringList, readStored, useStored, writeStored } from "@/lib/react/use-stored";
import type { NavCategory } from "@/lib/shell/categories";
import {
  GO_KEYS,
  NEW_LABEL,
  flattenPages,
  goTarget,
  matchPages,
  pageForPath,
  pushRecent,
  recentPages,
  type QuickPage,
} from "@/lib/shell/quick";
import type { SearchGroup } from "@/lib/services/core/search";

/* ── « Vos pages » (UX-34) : la liste du menu et la clé de l'appareil, partagées avec l'accueil ────────────── */

type Shared = { pages: QuickPage[]; key: string } | null;
let shared: Shared = null;
const sharedListeners = new Set<() => void>();
const subscribeShared = (l: () => void) => {
  sharedListeners.add(l);
  return () => {
    sharedListeners.delete(l);
  };
};
const useShared = () =>
  useSyncExternalStore(
    subscribeShared,
    () => shared,
    () => null,
  );

/** Les 4 dernières pages ouvertes (calculées sur l'appareil, sans réglage), sous « À faire » sur l'accueil. */
export function RecentPagesStrip() {
  const ctx = useShared();
  const raw = useStored(ctx?.key ?? "altair:vos-pages:-");
  const list = useMemo(() => (ctx ? recentPages(parseStringList(raw), ctx.pages) : []), [ctx, raw]);
  if (!list.length) return null;
  return (
    <section aria-label="Vos pages" className="mt-8" data-recent-pages>
      <h2 className="text-xs font-bold uppercase tracking-[0.08em] text-muted">Vos pages</h2>
      <ul className="mt-2.5 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        {list.map((p) => (
          <li key={p.href}>
            <Link
              href={p.href}
              className="flex min-h-12 items-center gap-2.5 rounded-xl border border-border bg-surface px-3 py-2 text-meta font-semibold text-fg hover:border-accent"
            >
              <Clock3 aria-hidden className="h-4 w-4 shrink-0 text-muted" />
              <span className="min-w-0 flex-1">
                <span className="block truncate">{p.label}</span>
                {p.group !== p.label && (
                  <span className="block truncate text-xs font-normal text-muted">{p.group}</span>
                )}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ── Recherche Ctrl K (UX-05) et raccourcis clavier (UX-33) ────────────────────────────────────────────────── */

type Row = {
  id: string;
  href: string;
  label: string;
  detail: string;
  section: string;
  kind: "page" | "recent" | "result" | "all";
};

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

/** Premier bouton ou lien « Nouveau … » visible de la page (raccourci N). */
function newButton(): HTMLElement | null {
  const all = document.querySelectorAll<HTMLElement>("main a[href], main button:not([disabled])");
  for (const el of all) {
    const text = el.getAttribute("aria-label") || el.textContent || "";
    if (NEW_LABEL.test(text) && el.getClientRects().length > 0) return el;
  }
  return null;
}

/**
 * Loupe discrète de l'en-tête et fenêtre de recherche : pages du menu (droits déjà appliqués), puis salariés,
 * fournisseurs, produits, fiches… (action serveur, mêmes droits que /recherche). Raccourcis : Ctrl K ou / (recherche),
 * G puis une lettre (module), N (nouveau), ? (aide). Jamais actifs pendant la saisie dans un champ.
 * `userId` : les pages récentes sont gardées par personne sur l'appareil (aucune donnée sensible, seulement des adresses du menu).
 */
export function QuickSearch({ categories, userId }: { categories: NavCategory[]; userId: string }) {
  const router = useRouter();
  const path = usePathname();
  const pages = useMemo(() => flattenPages(categories), [categories]);
  const storageKey = `altair:vos-pages:${userId}`;
  const dialog = useRef<HTMLDialogElement>(null);
  const help = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ q: string; groups: SearchGroup[] }>({ q: "", groups: [] });
  const [active, setActive] = useState(0);
  const [pending, startTransition] = useTransition();
  const mac = useClientValue(() => /Mac|iPhone|iPad/.test(navigator.userAgent), false);
  const listId = useId();

  // Liste du menu partagée avec « Vos pages » de l'accueil.
  useLayoutEffect(() => {
    shared = { pages, key: storageKey };
    for (const l of sharedListeners) l();
  }, [pages, storageKey]);

  // Chaque page du menu ouverte rejoint « Vos pages » (l'accueil lui-même n'y entre pas).
  useEffect(() => {
    const p = pageForPath(pages, path);
    if (p) writeStored(storageKey, JSON.stringify(pushRecent(parseStringList(readStored(storageKey)), p.href)));
  }, [path, pages, storageKey]);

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
    if (found.q === q)
      for (const g of found.groups)
        for (const it of g.items)
          out.push({
            id: `${g.key}-${it.id}`,
            href: it.href,
            label: it.title,
            detail: it.detail,
            section: g.label,
            kind: "result",
          });
    if (q.length >= 2)
      out.push({
        id: "all",
        href: `/recherche?q=${encodeURIComponent(q)}`,
        label: `Tous les résultats pour « ${q} »`,
        detail: "",
        section: "",
        kind: "all",
      });
    return out;
  }, [query, found, pages, recent]);
  const current = Math.min(active, Math.max(rows.length - 1, 0));

  const onQuery = (v: string) => {
    setQuery(v);
    setActive(0);
    if (timer.current) clearTimeout(timer.current);
    const q = v.trim();
    if (q.length < 2) return;
    timer.current = setTimeout(
      () =>
        startTransition(async () => {
          const groups = await quickSearchAction(q).catch(() => [] as SearchGroup[]);
          setFound({ q, groups });
        }),
      200,
    );
  };
  const openSearch = () => {
    help.current?.close();
    if (!dialog.current?.open) dialog.current?.showModal();
    input.current?.select();
  };
  const go = (href: string) => {
    dialog.current?.close();
    router.push(href);
  };

  // Raccourcis clavier généraux (ordinateur) : une seule écoute, valeurs lues à jour par useLatest.
  const latest = useLatest({ categories, openSearch, router });
  useEffect(() => {
    let g = 0;
    const onKey = (e: KeyboardEvent) => {
      const { categories: cats, openSearch: open, router: r } = latest.current;
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        open();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || isTyping(e.target)) return;
      if (document.querySelector("dialog[open]")) return;
      if (g && Date.now() - g < 1500) {
        g = 0;
        const href = goTarget(cats, e.key);
        if (href) {
          e.preventDefault();
          r.push(href);
        }
        return;
      }
      if (e.key === "/") {
        e.preventDefault();
        open();
      } else if (e.key === "?") {
        e.preventDefault();
        help.current?.showModal();
      } else if (e.key === "g" || e.key === "G") g = Date.now();
      else if (e.key === "n" || e.key === "N") {
        const b = newButton();
        if (b) {
          e.preventDefault();
          b.click();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [latest]);

  const onListKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((current + 1) % Math.max(rows.length, 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((current - 1 + rows.length) % Math.max(rows.length, 1));
    } else if (e.key === "Enter") {
      const row = rows[current];
      if (row) {
        e.preventDefault();
        go(row.href);
      }
    }
  };

  const ctrl = mac ? "⌘ K" : "Ctrl K";
  const box =
    "m-auto rounded-3xl border border-border bg-surface p-0 text-fg shadow-float backdrop:bg-fg/30 backdrop:backdrop-blur-sm";
  return (
    <>
      <button
        type="button"
        onClick={openSearch}
        data-quick-search-open
        title={`Rechercher (${ctrl})`}
        aria-label={`Rechercher (${ctrl})`}
        aria-keyshortcuts="Control+K Meta+K /"
        className="hidden h-9 w-9 shrink-0 place-items-center rounded-full text-muted hover:bg-surface/70 hover:text-fg pointer-coarse:h-11 pointer-coarse:w-11 sm:grid"
      >
        <Search className="h-[18px] w-[18px]" aria-hidden />
      </button>

      <dialog
        ref={dialog}
        aria-label="Rechercher"
        data-quick-search
        className={`${box} mt-[12vh] w-[min(640px,calc(100vw-2rem))]`}
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current?.close();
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
            placeholder="Une page, un salarié, un fournisseur, un produit…"
            aria-label="Rechercher"
            maxLength={60}
            className="h-14 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted focus-visible:outline-none focus-visible:ring-0"
          />
          {pending && (
            <span className="text-xs text-muted" role="status">
              Recherche…
            </span>
          )}
          <button
            type="button"
            onClick={() => dialog.current?.close()}
            aria-label="Fermer"
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full hover:bg-surface-2"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
        <ul
          id={listId}
          role="listbox"
          aria-label="Résultats"
          className="max-h-[60vh] overflow-y-auto p-2"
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
                    if (i !== current) setActive(i);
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
              help.current?.showModal();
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
        className={`${box} w-[min(460px,calc(100vw-2rem))]`}
        onClick={(e) => {
          if (e.target === help.current) help.current?.close();
        }}
      >
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <h2 className="text-lg font-bold">Raccourcis clavier</h2>
          <button
            type="button"
            onClick={() => help.current?.close()}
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
