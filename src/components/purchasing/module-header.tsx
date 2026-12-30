import { LienIci } from "@/components/ui/lien-ici";
import type { ReactNode } from "react";
import { ArrowLeft, Plus, Search } from "lucide-react";

/**
 * En-tête des écrans du module Achats sur tablette et téléphone (v0.203) : flèche retour, grand titre, puis à droite la loupe
 * et le bouton « + » foncé avec son libellé. Aucune phrase d'aide (écrans minimalistes, demande du porteur).
 */
export function ModuleHeader({
  title,
  back = "/achats/accueil",
  searchHref,
  addHref,
  addLabel = "Ajouter",
  children,
}: {
  title: string;
  back?: string | null;
  searchHref?: string;
  addHref?: string;
  addLabel?: string;
  children?: ReactNode;
}) {
  return (
    <header className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 sm:mb-4" data-module-header>
      {back && (
        <LienIci
          href={back}
          aria-label="Retour"
          // Audit design D-15 (v0.751) : sur ordinateur, le menu de gauche montre déjà où l'on est ; la flèche vers l'accueil
          // Achats n'y est plus répétée. Une flèche vers une page précise (fiche, inventaire…) reste partout.
          className={`module-header-back ${back === "/achats/accueil" ? "lg:hidden " : ""}-ml-1 grid h-10 w-10 shrink-0 place-items-center rounded-full text-fg hover:bg-surface-2 touch-manipulation`}
        >
          <ArrowLeft className="h-6 w-6" aria-hidden />
        </LienIci>
      )}
      <h1 className="min-w-[min(100%,9rem)] flex-1 truncate text-xl font-semibold leading-tight tracking-[-0.02em] sm:text-2xl">
        {title}
      </h1>
      {children && (
        <div className="module-header-actions order-last flex max-w-full items-center gap-2 sm:order-none">
          {children}
        </div>
      )}
      {searchHref && (
        <LienIci
          href={searchHref}
          aria-label="Rechercher"
          className="grid h-12 w-12 shrink-0 place-items-center rounded-full border border-border bg-surface shadow-xs touch-manipulation"
        >
          <Search className="h-5 w-5" aria-hidden />
        </LienIci>
      )}
      {addHref && (
        <LienIci
          href={addHref}
          // Audit design D-22 (v0.754) : le bouton dit ce qu'il fait (« + Nouvelle fiche ») au lieu d'un « + » seul.
          className="inline-flex h-12 shrink-0 items-center gap-1.5 rounded-btn bg-accent px-4 text-sm font-semibold text-white shadow-float touch-manipulation"
        >
          <Plus className="h-5 w-5" aria-hidden />
          {addLabel}
        </LienIci>
      )}
    </header>
  );
}

/** Image d'un produit (vraie photo, sinon illustration) dans un cadre arrondi, comme une vignette photo. */
export { ProductThumb } from "./product-thumb";
