/** Retrouver un lot : champ de recherche, sites concernés et rappel. */
import Link from "next/link";
import { Card, SEARCH_INPUT } from "@/components/ui/primitives";
import { MapPin } from "lucide-react";
import { pluriel } from "@/lib/format/pluriel";

export function ChercherLot({ q }: { q: string }) {
  return (
    <form method="get" action="/haccp/tracabilite/lot" className="mb-6 flex flex-wrap items-end gap-2">
      <div className="min-w-0 flex-1">
        <label htmlFor="lot-q" className="mb-1.5 block text-meta font-medium text-fg">
          N° de lot ou produit
        </label>
        <input
          id="lot-q"
          name="q"
          {...SEARCH_INPUT}
          defaultValue={q}
          minLength={2}
          maxLength={60}
          className="h-11 w-full rounded-btn border border-border px-3 text-sm text-fg"
          placeholder="Ex. L2311A ou saumon"
        />
      </div>
      <button
        type="submit"
        className="h-11 rounded-btn bg-accent shadow-accent hover:bg-accent-strong px-4 text-sm font-semibold text-white"
      >
        Rechercher
      </button>
    </form>
  );
}

export function SitesConcernes({
  sites,
  sections,
  query,
  canAlert,
}: {
  sites: string[];
  sections: { id: string; n: number; label: string }[];
  query: string;
  canAlert: boolean;
}) {
  return (
    <Card data-testid="lot-sites">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-danger/10 text-danger">
            <MapPin className="h-5 w-5" aria-hidden />
          </span>
          <div className="min-w-0">
            <h2 className="text-lead font-semibold leading-snug text-fg">
              {pluriel(sites.length, "site concerné", "sites concernés")}
            </h2>
            <p className="mt-0.5 text-sm text-muted">{sites.join(", ")}</p>
          </div>
        </div>
        {canAlert && (
          <Link
            href={`/haccp/alerte?lot=${encodeURIComponent(query)}`}
            className="inline-flex h-11 items-center justify-center rounded-btn bg-danger px-4 text-sm font-semibold text-white hover:brightness-110 max-sm:w-full"
          >
            Lancer un rappel
          </Link>
        )}
      </div>
      {sections.length > 1 && (
        <nav aria-label="Résultats trouvés" className="mt-4 flex flex-wrap gap-2 border-t border-border pt-4">
          {sections.map((x) => (
            <a
              key={x.id}
              href={`#${x.id}`}
              className="inline-flex h-9 items-center rounded-full border border-border bg-surface px-3 text-meta font-semibold text-fg hover:border-border-strong hover:bg-surface-2"
            >
              {x.label}
            </a>
          ))}
        </nav>
      )}
    </Card>
  );
}
