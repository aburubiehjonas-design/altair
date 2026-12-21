"use client";
import Link from "next/link";
import { useMemo, type ReactNode } from "react";
import { Clock3 } from "lucide-react";
import { useSyncExternalStore } from "react";
import { parseStringList, useStored } from "@/lib/react/use-stored";
import { recentPages, type QuickPage } from "@/lib/shell/quick";

/* ── « Vos pages » (UX-34) : la liste du menu et la clé de l'appareil, partagées avec l'accueil ────────────── */

type Shared = { pages: QuickPage[]; key: string } | null;
let shared: Shared = null;
/** Posé par la recherche (QuickSearch) : la liste du menu et la clé de l'appareil. */
export function setSharedPages(next: Shared) {
  shared = next;
  for (const l of sharedListeners) l();
}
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
              prefetch={false}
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

/**
 * Audit design D-01 (v0.751) : sur ordinateur, hors module (accueil, notifications…), les onglets du haut listent déjà les
 * modules ; la colonne de gauche montre à la place « Vos pages » (les 6 dernières ouvertes). Tant qu'aucune page n'a été
 * ouverte sur l'appareil, `fallback` (la liste des modules) reste affiché : la colonne n'est jamais vide.
 */
export function SidebarRecentPages({ fallback }: { fallback: ReactNode }) {
  const ctx = useShared();
  const raw = useStored(ctx?.key ?? "altair:vos-pages:-");
  const list = useMemo(() => (ctx ? recentPages(parseStringList(raw), ctx.pages).slice(0, 6) : []), [ctx, raw]);
  if (!list.length) return <>{fallback}</>;
  return (
    <div className="nav-group mb-4" data-nav-recent>
      <p className="nav-group-title px-2 pb-1.5 pt-1 text-xs font-semibold text-muted">Vos pages</p>
      <ul className="space-y-0.5">
        {list.map((p) => (
          <li key={p.href}>
            <Link
              prefetch={false}
              href={p.href}
              title={p.group !== p.label ? `${p.group} · ${p.label}` : p.label}
              className="nav-item group relative flex min-h-9 items-center gap-2.5 rounded-lg px-2.5 py-1 text-sm font-medium text-fg/75 hover:bg-surface/70 hover:text-fg"
            >
              <Clock3 aria-hidden className="h-4 w-4 shrink-0 text-muted" />
              <span className="nav-label min-w-0 flex-1">
                <span className="block truncate">{p.label}</span>
                {p.group !== p.label && (
                  <span className="block truncate text-xs font-normal text-muted">{p.group}</span>
                )}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
