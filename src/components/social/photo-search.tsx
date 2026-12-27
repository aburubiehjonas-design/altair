import Link from "next/link";
import { EmptyState, Input } from "@/components/ui/primitives";
import { PHOTOS_PER_PAGE } from "@/lib/social/photo-order";

export const photoQuery = (q: string | string[] | undefined) => (typeof q === "string" ? q.trim().slice(0, 80) : "");

/** Recherche dans « Mes photos » (Google, Instagram, Facebook), dès que la photothèque dépasse une page. */
export function PhotoSearch({
  page,
  establishmentId,
  q,
  total,
  found,
}: {
  /** Adresse de la photothèque, sans paramètre. */
  page: string;
  establishmentId: string;
  q: string;
  total: number;
  found: number;
}) {
  if (!q && total <= PHOTOS_PER_PAGE) return null;
  return (
    <>
      <form method="get" action={`${page}#photos`} role="search" className="mt-4" data-photo-search>
        <input type="hidden" name="e" value={establishmentId} />
        <label htmlFor="photo-q" className="sr-only">
          Chercher une photo
        </label>
        <Input
          key={q}
          id="photo-q"
          name="q"
          type="search"
          enterKeyHint="search"
          maxLength={80}
          defaultValue={q}
          placeholder="Nom de la photo ou du plat"
          className="w-full sm:max-w-sm"
        />
      </form>
      {q && found === 0 && (
        <div className="mt-4">
          <EmptyState title="Aucune photo ne correspond">
            Rien pour « {q} ».{" "}
            <Link href={`${page}?e=${establishmentId}`} className="text-accent underline">
              Revoir toutes les photos
            </Link>
          </EmptyState>
        </div>
      )}
    </>
  );
}
