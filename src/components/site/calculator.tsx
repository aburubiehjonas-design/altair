"use client";
import { useMemo, useState } from "react";
import { Check, ExternalLink, Minus, Plus } from "lucide-react";
import {
  CATEGORIES,
  PRICES_CHECKED_LABEL,
  UNIT_LABEL,
  lowestRef,
  pricedRefs,
  type CategoryId,
  type PriceUnit,
} from "@/lib/site/competitors";
import { MAX_RESTAURANTS, clampInt, computeSavings, formatEuros, type Line } from "@/lib/site/savings";
import { CountUp } from "./motion";

interface Choice {
  on: boolean;
  ref: string;
  customEuros: string;
}
const CUSTOM = "custom";

/**
 * Calculateur d'économies : le visiteur indique ses restaurants, ses salariés et les logiciels qu'il paie aujourd'hui
 * (référence publique sourcée, ou son propre montant). Calcul en centimes entiers (src/lib/site/savings.ts).
 */
export function SavingsCalculator() {
  const [restaurants, setRestaurants] = useState(1);
  const [employees, setEmployees] = useState(12);
  const [choices, setChoices] = useState<Record<CategoryId, Choice>>(
    () =>
      Object.fromEntries(CATEGORIES.map((c) => [c.id, { on: true, ref: lowestRef(c).id, customEuros: "" }])) as Record<
        CategoryId,
        Choice
      >,
  );
  const set = (id: CategoryId, patch: Partial<Choice>) => setChoices((s) => ({ ...s, [id]: { ...s[id], ...patch } }));

  const lines = useMemo<Line[]>(
    () =>
      CATEGORIES.filter((c) => choices[c.id].on).map((c) => {
        const ch = choices[c.id];
        if (ch.ref === CUSTOM)
          return { category: c.id, cents: clampInt(ch.customEuros, 0, 100_000) * 100, unit: "account" as PriceUnit };
        const ref = pricedRefs(c).find((r) => r.id === ch.ref) ?? lowestRef(c);
        return { category: c.id, cents: ref.cents, unit: ref.unit };
      }),
    [choices],
  );
  const result = useMemo(() => computeSavings({ restaurants, employees, lines }), [restaurants, employees, lines]);
  // Euros entiers arrondis au plus proche, en arithmétique entière (les lignes affichent le montant exact).
  const euros = (cents: number) => (cents + 50 - ((cents + 50) % 100)) / 100;

  return (
    <div className="grid gap-6 lg:grid-cols-[1.25fr_1fr] lg:items-start">
      <div className="st-card p-5 sm:p-8">
        <div className="grid gap-5 sm:grid-cols-2">
          <Stepper
            label="Vos restaurants"
            value={restaurants}
            min={1}
            max={MAX_RESTAURANTS}
            onChange={setRestaurants}
          />
          <Stepper label="Vos salariés, au total" value={employees} min={1} max={5000} onChange={setEmployees} />
        </div>
        <p className="mt-8 font-display text-lg font-bold tracking-[-0.02em]">Ce que vous payez aujourd&apos;hui</p>
        <p className="mt-1 text-sm text-muted">
          Cochez vos besoins. Choisissez un prix public de référence, ou saisissez ce que vous payez réellement.
        </p>
        <ul className="mt-5 space-y-3">
          {CATEGORIES.map((c) => {
            const ch = choices[c.id];
            const refs = pricedRefs(c);
            const ref = refs.find((r) => r.id === ch.ref);
            const amount = result.lines.find((l) => l.category === c.id)?.monthlyCents ?? 0;
            return (
              <li
                key={c.id}
                className={`rounded-2xl border p-4 transition-colors ${ch.on ? "border-border-strong bg-surface" : "border-border bg-surface-2/50"}`}
              >
                <div className="flex items-start gap-3">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={ch.on}
                    aria-label={c.label}
                    onClick={() => set(c.id, { on: !ch.on })}
                    className={`mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-lg border transition-colors ${ch.on ? "border-accent bg-accent text-white" : "border-border-strong bg-surface"}`}
                  >
                    {ch.on && <Check className="h-4 w-4" aria-hidden />}
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                      <p className="font-display text-body font-semibold">{c.label}</p>
                      <p className={`num text-sm font-semibold ${ch.on ? "text-fg" : "text-muted line-through"}`}>
                        {formatEuros(amount)} <span className="font-normal text-muted">/ mois</span>
                      </p>
                    </div>
                    {ch.on && (
                      <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_auto]">
                        <label className="sr-only" htmlFor={`ref-${c.id}`}>
                          Référence de prix pour {c.label}
                        </label>
                        <select
                          id={`ref-${c.id}`}
                          value={ch.ref}
                          onChange={(e) => set(c.id, { ref: e.target.value })}
                          className="h-10 w-full rounded-btn border border-border bg-field px-3 text-sm"
                        >
                          {refs.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.vendor} {r.offer} · {formatEuros(r.cents)} {UNIT_LABEL[r.unit]}
                              {r.tax === "HT" ? " HT" : ", taxes non précisées"}
                              {r.secondary ? " (relevé par un comparateur, non confirmé par l'éditeur)" : ""}
                            </option>
                          ))}
                          <option value={CUSTOM}>Mon propre montant</option>
                        </select>
                        {ch.ref === CUSTOM && (
                          <div className="relative">
                            <label className="sr-only" htmlFor={`amt-${c.id}`}>
                              Montant mensuel total en euros pour {c.label}
                            </label>
                            <input
                              id={`amt-${c.id}`}
                              inputMode="numeric"
                              pattern="[0-9]*"
                              placeholder="0"
                              value={ch.customEuros}
                              onChange={(e) =>
                                // Audit ChatGPT WEB-03 : « 19,90 » collé garde 19 € (les centimes sont ignorés), jamais 1 990 €.
                                set(c.id, {
                                  customEuros: e.target.value
                                    .replace(/[.,].*$/, "")
                                    .replace(/\D/g, "")
                                    .slice(0, 6),
                                })
                              }
                              className="num h-10 w-full rounded-btn border border-border bg-field pl-3 pr-16 text-right text-sm sm:w-36"
                            />
                            <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted">
                              € / mois
                            </span>
                          </div>
                        )}
                      </div>
                    )}
                    {ch.on && ref && (
                      <p className="mt-2 text-xs leading-relaxed text-muted">
                        {ref.conditions} Prix {ref.tax === "HT" ? "hors taxes" : "tel que publié"}.{" "}
                        <a
                          href={ref.source}
                          target="_blank"
                          rel="noopener noreferrer nofollow"
                          className="inline-flex items-center gap-1 font-medium text-accent underline-offset-2 hover:underline"
                        >
                          Source
                          <ExternalLink className="h-3 w-3" aria-hidden />
                        </a>
                      </p>
                    )}
                    {ch.on && ch.ref === CUSTOM && (
                      <p className="mt-2 text-xs text-muted">
                        Saisissez le total mensuel de ce poste pour tous vos restaurants.
                      </p>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      </div>

      <div className="ink st-night rounded-sheet p-6 shadow-float sm:p-8 lg:sticky lg:top-24" aria-live="polite">
        <div aria-hidden className="st-aurora" />
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-white/55">
          Vos abonnements aujourd&apos;hui
        </p>
        <p className="mt-3 font-display text-5xl font-extrabold tracking-[-0.04em] sm:text-6xl">
          <CountUp value={euros(result.monthlyCents)} format="euros" duration={700} />
          <span className="ml-2 text-lg font-medium text-white/55">/ mois</span>
        </p>
        <dl className="mt-6 divide-y divide-white/10 border-y border-white/10">
          {[
            ["Sur un an", result.yearlyCents],
            ["Sur 5 ans", result.fiveYearsCents],
            ["Sur 10 ans", result.tenYearsCents],
          ].map(([label, cents]) => (
            <div key={label as string} className="flex items-baseline justify-between py-3.5">
              <dt className="text-sm text-white/65">{label}</dt>
              <dd className="font-display text-2xl font-bold tracking-[-0.03em]">
                <CountUp value={euros(cents as number)} format="euros" duration={900} />
              </dd>
            </div>
          ))}
        </dl>
        <div className="mt-6 rounded-2xl border border-white/14 bg-white/6 p-5">
          <div className="flex items-baseline justify-between">
            <p className="font-display text-lg font-semibold">Avec ALTAIR</p>
            <p className="font-display text-4xl font-extrabold tracking-[-0.04em]">0&nbsp;€</p>
          </div>
          <p className="mt-3 text-sm text-white/70">Économie possible sur 10 ans</p>
          <p className="st-grad font-display text-4xl font-extrabold tracking-[-0.04em] sm:text-5xl">
            <CountUp value={euros(result.tenYearsCents)} format="euros" duration={1100} />
          </p>
        </div>
        <p className="mt-5 text-xs leading-relaxed text-white/50">
          Estimation à partir de prix publics relevés le {PRICES_CHECKED_LABEL} ou de vos propres montants, hors
          options, hors matériel et hors remises. Somme indicative : elle additionne des prix HT et des prix dont les
          taxes ne sont pas précisées, et certaines offres demandent un forfait ou un engagement (conditions sous chaque
          prix) ; si un seul logiciel couvre plusieurs besoins, gardez son prix une fois avec « Mon propre montant ».
          ALTAIR couvre les fonctions décrites pour chaque module, pas la totalité de chaque logiciel cité.
        </p>
      </div>
    </div>
  );
}

function Stepper({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
}) {
  const id = `st-${label.replace(/\W+/g, "-")}`;
  return (
    <div>
      <label htmlFor={id} className="mb-2 block text-sm font-medium">
        {label}
      </label>
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-label={`Diminuer : ${label}`}
          onClick={() => onChange(clampInt(value - 1, min, max))}
          className="grid h-12 w-12 shrink-0 place-items-center rounded-full border border-border-strong hover:bg-surface-2"
        >
          <Minus className="h-4 w-4" aria-hidden />
        </button>
        <input
          id={id}
          inputMode="numeric"
          pattern="[0-9]*"
          value={value}
          onChange={(e) => onChange(clampInt(e.target.value.replace(/\D/g, ""), min, max))}
          className="num h-12 w-full rounded-full border border-border bg-field text-center font-display text-xl font-bold"
        />
        <button
          type="button"
          aria-label={`Augmenter : ${label}`}
          onClick={() => onChange(clampInt(value + 1, min, max))}
          className="grid h-12 w-12 shrink-0 place-items-center rounded-full border border-border-strong hover:bg-surface-2"
        >
          <Plus className="h-4 w-4" aria-hidden />
        </button>
      </div>
    </div>
  );
}
