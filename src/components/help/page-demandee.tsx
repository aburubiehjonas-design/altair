import Link from "next/link";
import { ArrowRight } from "lucide-react";
import type { PageAsked } from "@/lib/help/page-demandee";
import { buttonClass } from "@/components/ui/primitives";

/** « À quoi sert la page Équipe ? » : où elle est, un bouton pour l'ouvrir ; ce qu'on y fait suit, en guides (tour 211). */
export function PageDemandee({ pages, gestures }: { pages: readonly PageAsked[]; gestures: boolean }) {
  return (
    <div data-help-page className="space-y-3 text-body leading-relaxed text-fg">
      <p>
        {pages.length > 1
          ? "Plusieurs pages portent ce nom."
          : pages[0]!.where
            ? `Dans le menu : ${pages[0]!.where}.`
            : "C'est un onglet, en bas de votre écran."}{" "}
        {gestures && "Voici ce qu'on y fait, juste en dessous."}
      </p>
      <div className="flex flex-wrap gap-2">
        {pages.map((p) => (
          <Link key={p.href} href={p.href} className={buttonClass("primary")}>
            <span>
              Ouvrir « {p.label} »{pages.length > 1 && ` (${p.where})`}
            </span>
            <ArrowRight className="h-4 w-4" aria-hidden />
          </Link>
        ))}
      </div>
    </div>
  );
}
