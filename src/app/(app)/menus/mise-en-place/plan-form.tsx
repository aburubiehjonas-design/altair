"use client";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition, type SubmitEvent } from "react";
import { Input } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";
import { filterProducts } from "@/lib/purchasing/product-filter";
import { useStored, writeStored } from "@/lib/react/use-stored";
import { PLAN_KEY, keepPlan, keptPlan, planFrom, planQuery } from "@/lib/recipes/last-plan";

type Dish = { id: string; name: string; servings: number | null };

/** Couverts prévus par plat. Le résultat s'ouvre à l'écran : au téléphone, il restait caché sous la liste des plats. */
export function PlanForm({ dishes, asked }: { dishes: Dish[]; asked: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [query, setQuery] = useState("");
  const [empty, setEmpty] = useState(false);
  const options = useMemo(() => dishes.map((d) => ({ value: d.id, name: d.name })), [dishes]);
  const shown = query.trim() ? new Set(filterProducts(options, query).map((o) => o.value)) : null;
  const stored = useStored(PLAN_KEY);
  const kept = asked ? null : keptPlan(stored, new Set(dishes.map((d) => d.id)));
  const open = (q: string) => {
    writeStored(PLAN_KEY, keepPlan(q));
    start(() => router.push(`/menus/mise-en-place?${q}#a-preparer`));
  };
  const submit = (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const plan = planFrom([...new FormData(e.currentTarget)].map(([k, v]) => [k, String(v)]));
    setEmpty(!plan.length);
    if (plan.length) open(planQuery(plan));
  };
  return (
    <form
      method="get"
      onSubmit={submit}
      // Un nombre refusé sur un plat masqué par la recherche : le montrer, sinon rien ne se passe.
      onInvalidCapture={() => setQuery("")}
      className="mt-3 space-y-2"
      data-mise-en-place-form
    >
      {kept && (
        <button
          type="button"
          onClick={(e) => {
            e.currentTarget.form?.reset();
            open(kept.query);
          }}
          className="min-h-11 w-full rounded-btn border border-border bg-surface px-3 text-sm font-medium text-accent hover:bg-surface-2"
        >
          Reprendre la dernière liste ({pluriel(kept.dishes, "plat")})
        </button>
      )}
      {dishes.length > 15 && (
        <Input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          // « Entrée » cherche : elle ne calcule pas une liste à moitié saisie.
          onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
          placeholder={`Rechercher parmi ${pluriel(dishes.length, "plat")}`}
          aria-label="Rechercher un plat"
        />
      )}
      <ul className="max-h-[60vh] space-y-1 overflow-y-auto pr-1">
        {dishes.map((d) => (
          <li key={d.id} className={shown && !shown.has(d.id) ? "hidden" : "flex items-center justify-between gap-3"}>
            <label htmlFor={`q_${d.id}`} className="line-clamp-2 min-w-0 flex-1 break-words text-sm">
              {d.name}
            </label>
            <input
              id={`q_${d.id}`}
              name={`q_${d.id}`}
              type="number"
              inputMode="numeric"
              min={0}
              max={5000}
              step={1}
              defaultValue={d.servings ?? ""}
              className="h-11 w-20 rounded-btn border border-border bg-surface px-2 text-right text-sm"
            />
          </li>
        ))}
        {shown?.size === 0 && <li className="py-2 text-sm text-muted">Aucun plat à ce nom.</li>}
      </ul>
      {empty && (
        <p role="alert" className="text-sm text-danger">
          Indiquez au moins un plat et son nombre de couverts.
        </p>
      )}
      <button
        type="submit"
        disabled={pending}
        className="inline-flex h-11 w-full items-center justify-center rounded-full bg-accent px-5 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:opacity-50"
      >
        {pending ? "Calcul…" : "Calculer la mise en place"}
      </button>
    </form>
  );
}
