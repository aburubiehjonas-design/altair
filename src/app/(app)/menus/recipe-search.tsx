"use client";
import { useRouter } from "next/navigation";
import { SearchHits, type SearchOption } from "@/components/purchasing/search-hits";

/** Ouvrir une fiche en tapant quelques lettres : une carte de cent plats fait vingt écrans de téléphone à faire défiler. */
export function RecipeSearch({ options }: { options: readonly SearchOption[] }) {
  const router = useRouter();
  return (
    <div className="mb-4 space-y-2" data-recipe-search>
      <SearchHits
        label="Rechercher une fiche technique"
        noun="fiche"
        options={options}
        onChoose={(id) => router.push(`/menus/${id}`)}
        adding
      />
    </div>
  );
}
