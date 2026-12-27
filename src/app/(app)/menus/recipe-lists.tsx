"use client";
/**
 * Fiches techniques rangées par catégorie : tableau à l'ordinateur, cartes au téléphone et sur tablette (audit 360°,
 * chantier 10, tour 23). Avec 250 fiches, la page pesait 1,3 Mo : les deux présentations partaient chacune deux fois. Le serveur
 * envoie les textes déjà mis en forme et les premières fiches ; les autres s'écrivent juste après l'ouverture.
 */
import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/components/ui/cn";
import { Img } from "@/components/ui/img";
import { ImgOr } from "@/components/ui/img-or";
import { PHONE_CARDS } from "@/components/ui/phone-cards";
import { Badge, tableClass } from "@/components/ui/primitives";
import { useStaged } from "@/components/ui/use-staged";
import "./fiches.css";

export interface RecipeView {
  id: string;
  name: string;
  photo: string | null;
  /** Image de remplacement (cartes), et si c'est une photo ou un dessin. */
  fallback: string;
  missingPrices: number;
  /** Textes déjà mis en forme ; null = donnée absente. */
  cost: string | null;
  price: string | null;
  foodCost: { text: string; high: boolean } | null;
  coefficient: string | null;
  margin: string | null;
  contains: string;
  traces: string;
  ingredients: number;
}

export interface RecipeGroupView {
  id: string;
  name: string;
  /** Adresse de l'illustration de la catégorie. */
  icon: string;
  rows: RecipeView[];
}

/** Les `n` premières fiches, catégorie par catégorie ; le nombre affiché à côté du titre reste celui de la catégorie. */
function firstOf(groups: readonly RecipeGroupView[], n: number) {
  let left = n;
  const out: { g: RecipeGroupView; rows: RecipeView[] }[] = [];
  for (const g of groups) {
    if (left <= 0) break;
    out.push({ g, rows: g.rows.length <= left ? g.rows : g.rows.slice(0, left) });
    left -= g.rows.length;
  }
  return out;
}

const total = (groups: readonly RecipeGroupView[]) => groups.reduce((n, g) => n + g.rows.length, 0);
const missingText = (n: number) => `${n} prix manquant${n > 1 ? "s" : ""}`;

function CategoryIcon({ src, className }: { src: string; className: string }) {
  return <Img src={src} alt="" aria-hidden className={cn("shrink-0", className)} />;
}

/** `children` : l'en-tête du tableau, écrit par la page à côté de l'explication de ses mots. */
export function RecipeTable({ groups, children }: { groups: readonly RecipeGroupView[]; children?: ReactNode }) {
  const n = useStaged(total(groups), 24, 60);
  return (
    <table className={`${tableClass} ${PHONE_CARDS}`}>
      {children}
      {firstOf(groups, n).map(({ g, rows }) => (
        <tbody key={g.id}>
          <tr>
            <td colSpan={7} className="bg-surface-2/40!">
              <span className="flex items-center gap-2 font-semibold">
                <CategoryIcon src={g.icon} className="h-6 w-6" />
                {g.name}
                <span className="num text-xs font-medium text-muted">{g.rows.length}</span>
              </span>
            </td>
          </tr>
          {rows.map((r) => (
            <tr key={r.id}>
              <td>
                <Link
                  prefetch={false}
                  href={`/menus/${r.id}`}
                  className="flex items-center gap-3 font-medium hover:underline"
                >
                  {r.photo ? (
                    <Img
                      src={`/media/${r.photo}`}
                      alt=""
                      className="h-9 w-9 shrink-0 rounded-lg object-cover"
                      loading="lazy"
                    />
                  ) : (
                    <Img
                      src={r.fallback}
                      alt=""
                      className={`h-9 w-9 shrink-0 rounded-lg bg-surface-2 ${r.fallback.startsWith("/produits/photo/") ? "object-cover" : "object-contain p-1.5"}`}
                      loading="lazy"
                    />
                  )}
                  {r.name}
                </Link>
                {r.missingPrices > 0 && (
                  <Badge tone="warning" className="ml-12">
                    {missingText(r.missingPrices)}
                  </Badge>
                )}
              </td>
              <td data-label="Coût / portion" className="num text-right">
                {r.cost ?? (
                  <span
                    data-manque="Le prix ou l'unité d'un ingrédient manque : ouvrez la fiche pour voir lequel."
                    className="text-muted"
                  >
                    Donnée manquante
                  </span>
                )}
              </td>
              <td data-label="Prix TTC" className="num text-right">
                {r.price ?? <span className="text-muted">Non renseigné</span>}
              </td>
              <td data-label="Coût nourriture" className="num text-right">
                {r.foodCost ? <Badge tone={r.foodCost.high ? "warning" : "success"}>{r.foodCost.text}</Badge> : "—"}
              </td>
              <td data-label="Coefficient" className="num text-right">
                {r.coefficient ?? "—"}
              </td>
              <td data-label="Marge HT / portion" className="num text-right">
                {r.margin ?? "—"}
              </td>
              <td data-label="Allergènes" className="max-w-56 text-xs text-muted">
                {r.contains || "Aucun déclaré"}
                {r.traces && <span className="block text-xs text-muted">traces : {r.traces}</span>}
              </td>
            </tr>
          ))}
        </tbody>
      ))}
    </table>
  );
}

/** Tablette : grandes cartes. Téléphone (`fiches.css`) : une ligne par fiche ; 107 fiches faisaient 25 écrans à faire défiler. */
export function RecipeCards({ groups }: { groups: readonly RecipeGroupView[] }) {
  const n = useStaged(total(groups), 24, 60);
  return firstOf(groups, n).map(({ g, rows }) => (
    <section key={g.id} className="mt-6 first:mt-0">
      <h2 className="mb-3 mt-6 flex items-center gap-2.5 text-lg font-bold first:mt-0" data-recipe-group={g.name}>
        <CategoryIcon src={g.icon} className="h-7 w-7" />
        {g.name}
        <span className="num text-sm font-medium text-muted">{g.rows.length}</span>
      </h2>
      <ul className="fiches grid grid-cols-2 gap-3 md:grid-cols-3">
        {rows.map((r) => (
          <li key={r.id}>
            <Link
              prefetch={false}
              href={`/menus/${r.id}`}
              className="flex h-full flex-col overflow-hidden rounded-3xl border border-border bg-surface shadow-xs touch-manipulation"
              data-recipe-card={r.name}
            >
              <span className="fiche-photo relative block aspect-square bg-surface-2">
                {r.photo ? (
                  <ImgOr
                    src={`/media/${r.photo}`}
                    alt=""
                    className="h-full w-full object-cover"
                    loading="lazy"
                    fallback={<Img src={r.fallback} alt="" className="h-full w-full object-contain p-[22%]" />}
                  />
                ) : (
                  <Img
                    src={r.fallback}
                    alt=""
                    className={
                      r.fallback.startsWith("/produits/photo/")
                        ? "h-full w-full object-cover"
                        : "h-full w-full object-contain p-[22%]"
                    }
                    loading="lazy"
                  />
                )}
                {r.missingPrices > 0 && (
                  <span className="absolute left-3 top-3 hidden rounded-lg bg-warning/15 px-2 py-1 text-xs font-bold text-warning md:block">
                    {missingText(r.missingPrices)}
                  </span>
                )}
              </span>
              <span className="fiche-texte flex flex-1 flex-col p-4">
                <span className="text-lead font-bold leading-snug break-words">{r.name}</span>
                <span className="mt-1 text-meta text-muted">
                  {r.ingredients} ingrédient{r.ingredients > 1 ? "s" : ""}
                </span>
                {r.missingPrices > 0 && (
                  <span className="text-meta font-semibold text-warning md:hidden">{missingText(r.missingPrices)}</span>
                )}
                <span
                  className="fiche-cout mt-auto block border-t border-border pt-3"
                  data-absent={!r.cost || undefined}
                >
                  <span className="block text-meta text-muted">Coût par portion</span>
                  <span className="num text-xl font-bold">{r.cost ?? "Donnée manquante"}</span>
                  {r.cost && <span className="text-meta text-muted"> HT</span>}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  ));
}
