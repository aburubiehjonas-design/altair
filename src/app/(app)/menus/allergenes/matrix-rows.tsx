"use client";
import { memo } from "react";
/**
 * Lignes de la matrice des allergènes et plats servis (audit 360°, chantier 10, tour 23). Avec 250 plats, 3 500 cases
 * partaient deux fois (1,4 Mo). Le serveur envoie une lettre par case ; les 40 premiers plats sont dans la page, les autres
 * s'écrivent juste après l'ouverture (l'impression passe par un bouton : la matrice est alors complète).
 */
import { aLieu } from "@/lib/format/lieu";
import { ActionForm } from "@/components/ui/action-form";
import { LazyDetails } from "@/components/ui/lazy-details";
import { useStaged } from "@/components/ui/use-staged";
import { ALLERGENS, allergensInWords } from "@/lib/recipes/allergens";
import { setAllergenPageDishesAction } from "./actions";

export interface DishAllergens {
  id: string;
  name: string;
  course: string;
  /** Une lettre par allergène, dans l'ordre d'`ALLERGENS` : « c » contient, « t » traces, « - » non. */
  cells: string;
  undeclared: string;
  hidden: boolean;
}

export function MatrixRows({ dishes }: { dishes: readonly DishAllergens[] }) {
  const n = useStaged(dishes.length, 40, 80);
  return (n < dishes.length ? dishes.slice(0, n) : dishes).map((d, i) => (
    <DishRow key={d.id} d={d} odd={i % 2 === 1} />
  ));
}

/** Gardée telle quelle pendant que les lignes suivantes s'écrivent. */
const DishRow = memo(function DishRow({ d, odd }: { d: DishAllergens; odd: boolean }) {
  return (
    // K-580 : la matrice imprimée suit la carte de l'établissement (plats décochés plus bas = pas imprimés).
    <tr
      data-not-served={d.hidden || undefined}
      className={`border-b border-border/60 ${odd ? "bg-surface-2/40" : ""} ${d.hidden ? "print:hidden" : ""}`}
    >
      <th scope="row" className="sticky left-0 z-10 bg-surface px-3 py-2 text-left font-normal">
        <span className="font-medium text-fg">{d.name}</span> <span className="text-xs text-muted">{d.course}</span>
        {d.hidden && <span className="ml-1 text-xs text-muted">· pas servi ici</span>}
        {d.undeclared && (
          <span
            className="ml-1 text-xs whitespace-nowrap text-warning"
            title={`Allergènes non vérifiés : ${d.undeclared}`}
          >
            à vérifier
          </span>
        )}
        <span className="allergenes-mots mt-1 text-sm text-fg">{allergensInWords(d.cells, d.undeclared !== "")}</span>
      </th>
      {ALLERGENS.map((a, k) => {
        const c = d.cells[k];
        return (
          <td
            key={a.code}
            className="p-1 text-center"
            aria-label={`${a.label} : ${c === "c" ? "contient" : c === "t" ? "traces" : "non"}`}
          >
            {c === "c" ? (
              <span className="font-bold text-danger">●</span>
            ) : c === "t" ? (
              <span className="text-warning">○</span>
            ) : (
              <span className="text-border-strong">·</span>
            )}
          </td>
        );
      })}
    </tr>
  );
});

/** A-20 (v0.561) : la carte est commune à la société ; chaque établissement montre seulement ses plats. */
export function ServedDishes({
  dishes,
  establishmentId,
  establishmentName,
}: {
  dishes: readonly DishAllergens[];
  establishmentId: string;
  establishmentName: string;
}) {
  return (
    <LazyDetails
      className="mt-4 rounded-btn border border-border p-3"
      data-allergen-dishes
      summaryClassName="cursor-pointer text-sm font-semibold text-fg"
      summary={`Plats servis ${aLieu(establishmentName)} (${dishes.filter((d) => !d.hidden).length} sur ${dishes.length})`}
    >
      {() => (
        <ActionForm
          action={setAllergenPageDishesAction}
          lus={{
            plat: dishes
              .filter((d) => !d.hidden)
              .map((d) => d.id)
              .join(","),
          }}
          hidden={{ establishmentId }}
          submit="Enregistrer les plats"
          className="mt-3 space-y-3"
        >
          <p className="text-xs text-muted">
            Décochez les plats que ce restaurant ne sert pas : ils disparaissent de sa page publique. Un nouveau plat
            apparaît par défaut.
          </p>
          <ul className="grid gap-1 sm:grid-cols-2">
            {dishes.map((d) => (
              <li key={d.id}>
                <input type="hidden" name="liste" value={d.id} />
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input type="checkbox" name="plat" value={d.id} defaultChecked={!d.hidden} className="h-5 w-5" />
                  <span>
                    {d.name} <span className="text-xs text-muted">{d.course}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </ActionForm>
      )}
    </LazyDetails>
  );
}
