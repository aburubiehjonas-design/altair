"use client";
import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import { useChanged } from "@/lib/react/use-changed";
import { Alert, Input, Label, Select } from "@/components/ui/primitives";
import type { FormState } from "@/components/ui/action-form";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { SearchHits } from "@/components/purchasing/search-hits";
import { mealPeopleAction, recordStaffMealAction } from "./actions";
import { sansCoupure } from "@/lib/web/coupure-reseau";

const idle: FormState = { status: "idle", message: null };
const PRICINGS = [
  { code: "offert", label: "Offert", hint: "avantage en nature au forfait" },
  { code: "cout", label: "Au coût", hint: "coût matière de la fiche" },
  { code: "prix_libre", label: "Prix libre", hint: "montant choisi" },
] as const;

export interface MealRecipe {
  id: string;
  name: string;
  course: string;
  costPerPortion: string | null;
}
export interface MealPerson {
  id: string;
  name: string;
  team: string;
  working: boolean;
}

export function MealForm({
  establishmentId,
  recipes,
  people: initialPeople,
  today,
  day,
  defaultService,
  mealValue,
  initialRecipeId = "",
}: {
  establishmentId: string;
  recipes: MealRecipe[];
  people: MealPerson[];
  today: string;
  /** Journée en cours (avant 4 h, la veille). */
  day: string;
  defaultService: "midi" | "soir";
  /** Valeur du repas en vigueur (texte affiché) ; null = non renseignée dans les paramètres de masse salariale. */
  mealValue: string | null;
  initialRecipeId?: string;
}) {
  const [s, a, p] = useActionState(sansCoupure(recordStaffMealAction, { uneFois: true }), idle);
  const aSubmit = useKeptSubmit(s, a);
  const ref = useRef<HTMLFormElement>(null);
  const [recipeId, setRecipeId] = useState(initialRecipeId);
  const [pricing, setPricing] = useState<string>("offert");
  const [people, setPeople] = useState(initialPeople);
  const [picked, setPicked] = useState<string[]>([]);
  if (useChanged(s) && s.status === "success") {
    setPeople(initialPeople);
    setPicked([]);
    setRecipeId("");
    setPricing("offert");
  }
  useEffect(() => {
    if (s.status === "success") {
      ref.current?.reset();
    }
  }, [s]);
  // « Au planning » et le salarié prêté dépendent du jour du repas, pas du jour où l'on saisit (C01-208).
  const changeDay = async (d: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || d > today) return;
    const next = await mealPeopleAction(establishmentId, d).catch(() => null);
    // La date a encore changé pendant la lecture : seule la dernière compte.
    if (!ref.current || new FormData(ref.current).get("mealDate") !== d) return;
    // Sans réseau, plus personne n'est dit « au planning » : mieux vaut cocher à la main qu'une mauvaise équipe.
    const list = next ?? initialPeople.map((x) => ({ ...x, working: false }));
    setPeople(list);
    setPicked((xs) => xs.filter((id) => list.some((x) => x.id === id)));
  };
  const recipe = recipes.find((r) => r.id === recipeId) ?? null;
  // Une carte de cent plats : quelques lettres, puis toucher le bon. Une fois choisi, la liste ne garde que lui.
  const long = recipes.length > 15;
  const options = useMemo(() => recipes.map((r) => ({ value: r.id, name: r.name })), [recipes]);
  const listed = long && recipe ? [recipe] : recipes;
  const working = people.filter((x) => x.working).map((x) => x.id);
  const toggle = (id: string) => setPicked((xs) => (xs.includes(id) ? xs.filter((x) => x !== id) : [...xs, id]));
  const big = "h-12 text-base";
  return (
    <form ref={ref} action={a} onSubmit={aSubmit} className="space-y-4">
      <input type="hidden" name="establishmentId" value={establishmentId} />
      <input type="hidden" name="pricing" value={pricing} />
      <div>
        <Label htmlFor="sm-recipe" required>
          Plat (fiche technique)
        </Label>
        {long && !recipe && (
          <div className="mb-2 space-y-2">
            <SearchHits label="Rechercher un plat" noun="plat" options={options} onChoose={setRecipeId} adding />
          </div>
        )}
        <Select
          id="sm-recipe"
          name="recipeId"
          value={recipeId}
          onChange={(e) => setRecipeId(e.target.value)}
          className={big}
          required
        >
          <option value="">{long && recipe ? "Changer de plat…" : "Choisir…"}</option>
          {listed.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </Select>
        {recipe && (
          <p className="mt-1 text-xs text-muted">
            Coût matière par portion :{" "}
            <strong className="text-fg">{recipe.costPerPortion ?? "Donnée manquante"}</strong> (dernier prix
            d&apos;achat)
          </p>
        )}
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="col-span-2 sm:col-span-1">
          <Label htmlFor="sm-date">Date</Label>
          <Input
            id="sm-date"
            name="mealDate"
            type="date"
            defaultValue={day}
            max={today}
            onChange={(e) => void changeDay(e.target.value)}
            className={big}
          />
        </div>
        <div>
          <Label htmlFor="sm-service">Service</Label>
          <Select id="sm-service" name="service" defaultValue={defaultService} className={big}>
            <option value="midi">Midi</option>
            <option value="soir">Soir</option>
            <option value="">—</option>
          </Select>
        </div>
        <div>
          <Label htmlFor="sm-portions">Portions</Label>
          <Input id="sm-portions" name="portions" inputMode="decimal" defaultValue="1" className={big} />
        </div>
      </div>
      <fieldset>
        <legend className="mb-1.5 flex w-full items-center justify-between text-meta font-medium text-fg">
          <span>Pour qui ?</span>
          <span className="flex gap-3 text-xs font-normal">
            {working.length > 0 && (
              <button
                type="button"
                className="font-medium text-accent hover:underline"
                onClick={() => setPicked(working)}
              >
                Toute l&apos;équipe au planning ({working.length})
              </button>
            )}
            {picked.length > 0 && (
              <button type="button" className="text-muted hover:text-fg hover:underline" onClick={() => setPicked([])}>
                Aucun
              </button>
            )}
          </span>
        </legend>
        {!people.length ? (
          <p className="text-xs text-muted">Aucun salarié dans cet établissement.</p>
        ) : (
          <div className="grid max-h-64 grid-cols-1 gap-1 overflow-y-auto rounded-xl border border-border p-2 sm:grid-cols-2">
            {people.map((x) => (
              <label
                key={x.id}
                className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-2 text-sm ${picked.includes(x.id) ? "bg-accent-soft" : "hover:bg-surface-2"}`}
              >
                <input
                  type="checkbox"
                  name="employeeId"
                  value={x.id}
                  checked={picked.includes(x.id)}
                  onChange={() => toggle(x.id)}
                  className="h-5 w-5"
                />
                <span className="min-w-0 flex-1">
                  {x.name}{" "}
                  {x.working && (
                    <span className="inline-block whitespace-nowrap rounded-full bg-success/12 px-2 py-0.5 text-xs font-semibold leading-4 text-success">
                      au planning
                    </span>
                  )}
                </span>
              </label>
            ))}
          </div>
        )}
        <Input
          name="beneficiaryName"
          maxLength={80}
          placeholder="Autre bénéficiaire (stagiaire, livreur…)"
          aria-label="Autre bénéficiaire"
          className="mt-2 h-11"
        />
      </fieldset>
      <div>
        <span className="mb-1.5 block text-meta font-medium text-fg">Prix</span>
        <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Prix du repas">
          {PRICINGS.map((x) => (
            <button
              key={x.code}
              type="button"
              role="radio"
              aria-checked={pricing === x.code}
              onClick={() => setPricing(x.code)}
              className={`min-h-14 rounded-btn border px-2 text-sm touch-manipulation ${pricing === x.code ? "border-accent bg-accent-soft font-semibold text-fg" : "border-border bg-surface text-muted shadow-xs hover:border-border-strong hover:bg-surface-2"}`}
            >
              {x.label}
              <span className="block text-xs font-normal text-muted">{x.hint}</span>
            </button>
          ))}
        </div>
        {pricing === "prix_libre" && (
          <div className="mt-2">
            <Label htmlFor="sm-paid" required>
              Montant payé par repas (€)
            </Label>
            <Input id="sm-paid" name="amountPaid" inputMode="decimal" placeholder="ex. 3,50" className={big} required />
          </div>
        )}
        {pricing === "cout" && recipe && !recipe.costPerPortion && (
          <p className="mt-2 text-xs text-warning">
            Coût inconnu : renseignez les prix d&apos;achat de la fiche, ou choisissez un autre mode.
          </p>
        )}
      </div>
      <p className="rounded-xl bg-surface-2/60 p-3 text-xs leading-relaxed text-muted">
        {mealValue ? (
          <>
            Avantage en nature estimé par repas : valeur du repas ({mealValue}) moins la participation payée, jamais
            négatif. À valider par votre gestionnaire de paie.
          </>
        ) : (
          <>
            Valeur du repas non renseignée (Finance, paramètres de masse salariale) : l&apos;avantage en nature ne sera
            pas calculé.
          </>
        )}
      </p>
      <Input
        name="comment"
        maxLength={300}
        placeholder="Commentaire (facultatif)"
        aria-label="Commentaire"
        className="h-11"
      />
      <button
        type="submit"
        disabled={p}
        className="inline-flex h-14 w-full select-none items-center justify-center gap-2 rounded-btn bg-accent px-4 text-base font-semibold tracking-[-0.005em] text-white shadow-accent hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none touch-manipulation"
      >
        {p ? "Enregistrement…" : picked.length > 1 ? `Enregistrer ${picked.length} repas` : "Enregistrer le repas"}
      </button>
      <div aria-live="polite">
        {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
      </div>
    </form>
  );
}
