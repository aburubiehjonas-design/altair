import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowLeft, Plus, Search } from "lucide-react";

/**
 * En-tête des écrans du module Achats sur tablette et téléphone (v0.203) : flèche retour, grand titre, puis à droite la loupe
 * et le bouton « + » foncé. Aucune phrase d'aide (écrans minimalistes, demande du porteur).
 */
export function ModuleHeader({ title, back = "/achats/accueil", searchHref, addHref, addLabel = "Ajouter", children }: {
  title: string; back?: string | null; searchHref?: string; addHref?: string; addLabel?: string; children?: ReactNode;
}) {
  return (
    <header className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 sm:mb-4" data-module-header>
      {back && <Link href={back} aria-label="Retour" className="-ml-1 grid h-10 w-10 shrink-0 place-items-center rounded-full text-fg hover:bg-surface-2 touch-manipulation"><ArrowLeft className="h-6 w-6" aria-hidden /></Link>}
      <h1 className="min-w-[7rem] flex-1 truncate text-[26px] font-bold leading-tight tracking-tight sm:text-3xl">{title}</h1>
      {children && <div className="order-last flex max-w-full items-center gap-2 sm:order-none">{children}</div>}
      {searchHref && <Link href={searchHref} aria-label="Rechercher" className="grid h-12 w-12 shrink-0 place-items-center rounded-full border border-border bg-surface shadow-xs touch-manipulation"><Search className="h-5 w-5" aria-hidden /></Link>}
      {addHref && <Link href={addHref} aria-label={addLabel} title={addLabel} className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-accent text-white shadow-float touch-manipulation"><Plus className="h-6 w-6" aria-hidden /></Link>}
    </header>
  );
}

/** Image d'un produit (vraie photo, sinon illustration) dans un cadre arrondi, comme une vignette photo. */
export function ProductThumb({ src, size = "md" }: { src: string; size?: "sm" | "md" | "lg" | "xl" }) {
  const photo = src.startsWith("/produits/photo/") || src.startsWith("/produits/phototheque/") || src.startsWith("/media/") || src.startsWith("/achats/mercuriales/categories/image/") || src.startsWith("/produits/categories/");
  // Photo de la base (v0.239) : détourée (fond transparent), posée entière sur fond blanc au lieu d'être rognée.
  const cutout = src.startsWith("/produits/photo/");
  const box = size === "sm" ? "h-9 w-9 rounded-full" : size === "lg" ? "h-full w-full rounded-none" : size === "xl" ? "h-20 w-20 rounded-2xl sm:h-24 sm:w-24" : "h-16 w-16 rounded-2xl sm:h-[72px] sm:w-[72px]";
  const pad = cutout ? (size === "sm" ? "p-0.5" : "p-1") : photo ? "" : size === "sm" ? "p-1.5" : size === "lg" ? "p-[18%]" : size === "xl" ? "p-3.5" : "p-2.5";
  return (
    <span className={`grid shrink-0 place-items-center overflow-hidden border border-border ${cutout ? "bg-white" : "bg-surface-2/60"} ${size === "lg" ? "border-0" : ""} ${box} ${pad}`} aria-hidden>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt="" className={`h-full w-full ${photo && !cutout ? "object-cover" : "object-contain"}`} loading="lazy" decoding="async" />
    </span>
  );
}
