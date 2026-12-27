import Link from "next/link";
import { ProductThumb } from "@/components/purchasing/module-header";
import { Pencil } from "lucide-react";
import { familyVisual } from "@/lib/purchasing/family-settings";
import { cn } from "@/components/ui/cn";
import type { MercurialesData } from "./mercuriales-donnees";

/** La rangée des catégories, avec le nombre de produits de chacune. */
export function FamillesMercuriales({
  canEditCategories,
  famCount,
  families,
  famille,
  familyIcons,
  familySettings,
  link,
  matching,
  view,
}: Pick<
  MercurialesData,
  | "canEditCategories"
  | "famCount"
  | "families"
  | "famille"
  | "familyIcons"
  | "familySettings"
  | "link"
  | "matching"
  | "view"
>) {
  return (
    <nav
      aria-label="Catégories de produits"
      className="-mx-1 mb-4 flex gap-2 overflow-x-auto px-1 pb-1"
      data-mercuriale-families
    >
      {/* v0.356 : en tête de la rangée, toujours visible même avec beaucoup de catégories. */}
      {/* v0.419 : bouton nommé « Catégories », visible même avec une seule catégorie (ou aucune) et pour qui gère les achats. */}
      {canEditCategories && (
        <Link
          href="/achats/mercuriales/categories"
          title="Ajouter, déplacer, renommer, supprimer les catégories, changer leur icône ou image"
          data-edit-categories
          className="flex h-11 shrink-0 items-center gap-2 rounded-full border border-border bg-surface px-4 text-sm font-semibold text-fg hover:border-accent"
        >
          <Pencil className="h-4 w-4 text-muted" aria-hidden />
          Catégories
        </Link>
      )}
      {[
        {
          key: null as string | null,
          label: "Toutes",
          count: view === "produits" ? new Set(matching.map((r) => r.offer.itemId)).size : matching.length,
        },
        ...families.map((f) => ({ key: f as string | null, label: f, count: famCount.get(f)!.size })),
      ].map((c) => (
        <Link
          key={c.label}
          href={link({ famille: c.key })}
          aria-current={famille === c.key ? "page" : undefined}
          className={cn(
            "flex h-11 shrink-0 items-center gap-2 rounded-full border pr-3.5 text-sm font-semibold",
            c.key && c.key !== "Autres" ? "pl-1.5" : "pl-4",
            famille === c.key ? "border-accent bg-accent text-white" : "border-border bg-surface",
          )}
        >
          {c.key && c.key !== "Autres" && (
            <ProductThumb src={familyVisual(c.key, familySettings, familyIcons)} size="sm" />
          )}
          {c.label}
          <span
            className={cn(
              "num rounded-full px-2 py-0.5 text-xs",
              famille === c.key ? "bg-white/90 text-accent" : "bg-surface-2 text-muted",
            )}
          >
            {c.count}
          </span>
        </Link>
      ))}
    </nav>
  );
}
