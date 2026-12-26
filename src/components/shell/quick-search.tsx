"use client";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Search } from "lucide-react";
import { useClientValue } from "@/lib/react/use-client-value";
import { useLatest } from "@/lib/react/use-latest";
import { parseStringList, readStored, writeStored } from "@/lib/react/use-stored";
import type { NavCategory } from "@/lib/shell/categories";
import { setSharedPages } from "./recent-pages";
import { earlyKey } from "@/lib/shell/early-keys";
import { NEW_LABEL, flattenPages, goTarget, pageForPath, pushRecent } from "@/lib/shell/quick";
import type { QuickSearchDialogs } from "./quick-search-dialogs";
import type { QuickAsk } from "./quick-search-etat";

/* ── Recherche Ctrl K (UX-05) et raccourcis clavier (UX-33) ────────────────────────────────────────────────── */

/** Les fenêtres (recherche et aide) sont chargées à part : elles ne pèsent pas sur l'ouverture de chaque écran (v0.911). */
const loadDialogs = () => import("./quick-search-dialogs").then((m) => m.QuickSearchDialogs);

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
  const [Dialogs, setDialogs] = useState<typeof QuickSearchDialogs | null>(null);
  const [ask, setAsk] = useState<QuickAsk | null>(null);
  const mac = useClientValue(() => /Mac|iPhone|iPad/.test(navigator.userAgent), false);

  // Liste du menu partagée avec « Vos pages » de l'accueil.
  useLayoutEffect(() => {
    setSharedPages({ pages, key: storageKey });
  }, [pages, storageKey]);

  // Chaque page du menu ouverte rejoint « Vos pages » (l'accueil lui-même n'y entre pas).
  useEffect(() => {
    const p = pageForPath(pages, path);
    if (p) writeStored(storageKey, JSON.stringify(pushRecent(parseStringList(readStored(storageKey)), p.href)));
  }, [path, pages, storageKey]);

  /** Lettres tapées avant que la fenêtre de recherche soit ouverte. */
  const early = useRef<string | null>(null);
  const takeEarly = () => {
    const typed = early.current;
    early.current = null;
    return typed;
  };
  const open = (kind: QuickAsk["kind"]) => {
    early.current = kind === "search" ? "" : null;
    setAsk((a) => ({ kind, n: (a?.n ?? 0) + 1 }));
    if (!Dialogs)
      loadDialogs().then(
        (d) => setDialogs(() => d),
        // Fichier introuvable (coupure) : la page de recherche complète prend le relais.
        () => {
          const typed = takeEarly();
          if (kind === "search") router.push(typed ? `/recherche?q=${encodeURIComponent(typed)}` : "/recherche");
        },
      );
  };

  // Raccourcis clavier généraux (ordinateur) : une seule écoute, valeurs lues à jour par useLatest.
  const latest = useLatest({ categories, open, router });
  useEffect(() => {
    let g = 0;
    const onKey = (e: KeyboardEvent) => {
      const { categories: cats, open: show, router: r } = latest.current;
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        show("search");
        return;
      }
      if (early.current !== null && !e.ctrlKey && !e.metaKey && !e.isComposing) {
        const { typed, taken } = earlyKey(early.current, e.key);
        early.current = typed;
        if (taken) {
          e.preventDefault();
          return;
        }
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
        show("search");
      } else if (e.key === "?") {
        e.preventDefault();
        show("help");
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

  const ctrl = mac ? "⌘ K" : "Ctrl K";
  return (
    <>
      <button
        type="button"
        onClick={() => open("search")}
        onPointerEnter={() => void loadDialogs().catch(() => undefined)}
        onFocus={() => void loadDialogs().catch(() => undefined)}
        data-quick-search-open
        title={`Rechercher (${ctrl})`}
        aria-label={`Rechercher (${ctrl})`}
        aria-keyshortcuts="Control+K Meta+K /"
        className="hidden h-9 w-9 shrink-0 place-items-center rounded-full text-muted hover:bg-surface/70 hover:text-fg pointer-coarse:h-11 pointer-coarse:w-11 sm:grid"
      >
        <Search className="h-[18px] w-[18px]" aria-hidden />
      </button>
      {Dialogs && ask && (
        <Dialogs
          ask={ask}
          takeEarly={takeEarly}
          pages={pages}
          storageKey={storageKey}
          categories={categories}
          ctrl={ctrl}
        />
      )}
    </>
  );
}
