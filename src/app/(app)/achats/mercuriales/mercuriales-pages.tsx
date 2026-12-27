import Link from "next/link";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { ShowAllLink } from "@/components/ui/pager";
import { buttonClass } from "@/components/ui/primitives";
import type { MercurialesData } from "./mercuriales-donnees";

/** Page précédente, page suivante, ou tout sur une page. */
export function PagesMercuriales({
  current,
  link,
  pages,
  showAll,
}: Pick<MercurialesData, "current" | "link" | "pages" | "showAll">) {
  return (
    <>
      {pages > 1 && showAll && (
        <nav aria-label="Pages" className="flex justify-center py-6" data-mercuriale-pages>
          <ShowAllLink all={{ href: link({ page: "tout" }), active: true, pagedHref: link({}) }} />
        </nav>
      )}
      {pages > 1 && !showAll && (
        <nav aria-label="Pages" className="flex flex-wrap items-center justify-center gap-3 py-6" data-mercuriale-pages>
          {current > 1 ? (
            <Link href={link({ page: current - 1 })} className={buttonClass("secondary", "md") + " h-12 gap-1.5"}>
              <ArrowLeft className="h-5 w-5" aria-hidden />
              Précédent
            </Link>
          ) : (
            <span
              className={buttonClass("secondary", "md") + " pointer-events-none h-12 gap-1.5 opacity-40"}
              aria-disabled
            >
              <ArrowLeft className="h-5 w-5" aria-hidden />
              Précédent
            </span>
          )}
          <span className="num min-w-20 text-center text-body font-semibold" aria-current="page">
            {current} / {pages}
          </span>
          <ShowAllLink all={{ href: link({ page: "tout" }), active: false, pagedHref: link({}) }} />
          {current < pages ? (
            <Link href={link({ page: current + 1 })} className={buttonClass("secondary", "md") + " h-12 gap-1.5"}>
              Suivant
              <ArrowRight className="h-5 w-5" aria-hidden />
            </Link>
          ) : (
            <span
              className={buttonClass("secondary", "md") + " pointer-events-none h-12 gap-1.5 opacity-40"}
              aria-disabled
            >
              Suivant
              <ArrowRight className="h-5 w-5" aria-hidden />
            </span>
          )}
        </nav>
      )}
    </>
  );
}
