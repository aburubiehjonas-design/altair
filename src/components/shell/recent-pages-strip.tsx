"use client";
import Link from "next/link";
import { useMemo } from "react";
import { Clock3 } from "lucide-react";
import { parseStringList, useStored } from "@/lib/react/use-stored";
import { recentPages } from "@/lib/shell/quick";
import { useShared } from "./recent-pages";

/** Les 4 dernières pages ouvertes (calculées sur l'appareil, sans réglage), sous « À faire » sur l'accueil. */
export function RecentPagesStrip() {
  const ctx = useShared();
  const raw = useStored(ctx?.key ?? "altair:vos-pages:-");
  const list = useMemo(() => (ctx ? recentPages(parseStringList(raw), ctx.pages) : []), [ctx, raw]);
  if (!list.length) return null;
  return (
    <section aria-label="Vos pages" className="mt-8" data-recent-pages>
      <h2 className="text-lead font-semibold text-fg">Vos pages</h2>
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
