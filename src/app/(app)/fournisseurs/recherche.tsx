/** Fournisseurs : recherche, archives et pastilles des familles. */
import { LiveSearchInput } from "@/components/purchasing/live-search";
import Link from "next/link";
import { Search } from "lucide-react";
import { groupByFamily } from "@/lib/purchasing/supplier-families";
import { cn } from "@/components/ui/cn";
import { type SupplierRow } from "./commun";

/** Recherche par nom, et bascule des fournisseurs archivés. */
export function Recherche({
  famille,
  showArchived,
  archivesHref,
}: {
  famille: string | null;
  showArchived: boolean;
  archivesHref: string;
}) {
  return (
    <form
      method="get"
      className="flex flex-wrap items-center gap-x-3 sm:mb-5"
      role="search"
      aria-label="Rechercher un fournisseur"
    >
      <label className="relative min-w-[min(15rem,100%)] flex-1">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
          aria-hidden
        />
        <span className="sr-only">Rechercher un fournisseur</span>
        <LiveSearchInput
          label="Rechercher un fournisseur"
          placeholder="Rechercher un fournisseur"
          className="h-11 w-full rounded-full border border-border bg-surface pl-9 pr-4 text-sm shadow-xs placeholder:text-muted"
        />
      </label>
      {famille && <input type="hidden" name="famille" value={famille} />}
      {showArchived && <input type="hidden" name="archives" value="1" />}
      <Link href={archivesHref} className="text-xs text-muted hover:text-fg">
        {showArchived ? "Masquer les archivés" : "Afficher les archivés"}
      </Link>
    </form>
  );
}

/** Une pastille par famille, avec son nombre de fournisseurs. */
export function Familles({
  byFamily,
  total,
  famille,
  famHref,
}: {
  byFamily: ReturnType<typeof groupByFamily<SupplierRow>>;
  total: number;
  famille: string | null;
  famHref: (f: string | null) => string;
}) {
  return (
    <nav aria-label="Familles" className="-mx-1 mb-4 flex gap-2 overflow-x-auto px-1 pb-1" data-family-chips>
      {[
        { family: null as string | null, n: total },
        ...byFamily.map((g) => ({ family: g.family as string | null, n: g.rows.length })),
      ].map((c) => {
        const on = c.family === famille;
        return (
          <Link
            key={c.family ?? "*"}
            href={famHref(c.family)}
            aria-current={on ? "page" : undefined}
            className={cn(
              "flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm touch-manipulation",
              on ? "border-accent bg-accent text-white" : "border-border bg-surface text-fg hover:border-border-strong",
            )}
          >
            {c.family ?? "Toutes"}
            <span className={cn("text-xs", on ? "text-white/80" : "text-muted")}>{c.n}</span>
          </Link>
        );
      })}
    </nav>
  );
}
