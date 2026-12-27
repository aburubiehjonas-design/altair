"use client";
/** Nombre de repas pris sur place : − et +, de 1 à 3. */
import type { Dispatch, SetStateAction } from "react";

export function MealStepper({ meals, setMeals }: { meals: number; setMeals: Dispatch<SetStateAction<number>> }) {
  return (
    <>
      <button
        type="button"
        aria-label="Un repas de moins"
        disabled={meals <= 1}
        onClick={() => setMeals((m) => Math.max(1, m - 1))}
        className="h-7 w-7 rounded-full border border-border disabled:opacity-40"
      >
        −
      </button>
      <span className="num w-4 text-center font-semibold">{meals}</span>
      <button
        type="button"
        aria-label="Un repas de plus"
        disabled={meals >= 3}
        onClick={() => setMeals((m) => Math.min(3, m + 1))}
        className="h-7 w-7 rounded-full border border-border disabled:opacity-40"
      >
        +
      </button>
    </>
  );
}
