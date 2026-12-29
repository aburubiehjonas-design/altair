"use client";
import { useState } from "react";
import {
  objectifAffiche as num,
  objectifsAffiches,
  objectivesFromTarget,
  parseObjectiveInput,
  type CaseObjectif as Key,
} from "@/lib/finance/planning-objectives";
import { cn } from "@/components/ui/cn";
import { Input, Label } from "@/components/ui/primitives";

/**
 * Cases des objectifs du planning (v0.408) : le CA HT visé et la masse salariale max en % remplissent tout seuls le coût max,
 * les heures max (coût ÷ coût horaire moyen chargé) et la productivité minimale. Les cases calculées restent modifiables.
 */
export function ObjectivesFields({
  initial,
  loadedRate,
  disabled,
}: {
  initial: Record<Key, string | null>;
  loadedRate: string | null;
  disabled: boolean;
}) {
  const [v, setV] = useState<Record<Key, string>>(() => objectifsAffiches(initial));
  const recompute = (next: Record<Key, string>, changed: Key) => {
    const pct = parseObjectiveInput(next.maxCostPct);
    const out = { ...next };
    const week =
      changed === "maxCostPct" || changed === "targetWeeklySalesHt"
        ? objectivesFromTarget(parseObjectiveInput(next.targetWeeklySalesHt), pct, loadedRate)
        : null;
    const month =
      changed === "maxCostPct" || changed === "targetMonthlySalesHt"
        ? objectivesFromTarget(parseObjectiveInput(next.targetMonthlySalesHt), pct, loadedRate)
        : null;
    if (week) {
      out.maxWeeklyCost = num(week.cost);
      if (week.hours) out.maxWeeklyHours = week.hours;
    }
    if (month) {
      out.maxMonthlyCost = num(month.cost);
      if (month.hours) out.maxMonthlyHours = month.hours;
    }
    // Productivité : celle de la semaine si le CA de la semaine est connu, sinon celle du mois.
    if (week || month) {
      const prod =
        objectivesFromTarget(parseObjectiveInput(next.targetWeeklySalesHt), pct, loadedRate)?.productivity ??
        month?.productivity;
      if (prod) out.minProductivityHt = num(prod);
    }
    return out;
  };
  const set = (k: Key) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const next = { ...v, [k]: e.target.value };
    setV(recompute(next, k));
  };
  const field = (k: Key, label: string, suffix: string, example: string, auto = false) => (
    <div className="space-y-1">
      <Label htmlFor={`ob-${k}`}>{label}</Label>
      <div className="relative">
        <Input
          id={`ob-${k}`}
          name={k}
          inputMode="decimal"
          value={v[k]}
          onChange={set(k)}
          placeholder={`ex. ${example}`}
          disabled={disabled}
          // « € », « h » et « % » tiennent dans 32 px : à 320 px, l'exemple d'un montant se lisait « ex. 1… » (C07-251).
          className={cn(suffix.length > 1 ? "pr-12" : "pr-8", auto && "bg-surface-2")}
          data-auto={auto ? "" : undefined}
        />
        <span aria-hidden className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted">
          {suffix}
        </span>
      </div>
    </div>
  );
  return (
    <div className="space-y-3" data-objectives-fields>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-2">
        {field("maxCostPct", "Masse salariale max", "%", "25")}
        {field("minProductivityHt", "Productivité min.", "€/h", "60", true)}
      </div>
      <p className="pt-1 text-xs font-semibold uppercase tracking-wide text-muted">Semaine</p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {field("targetWeeklySalesHt", "CA HT visé", "€", "15000")}
        {field("maxWeeklyCost", "Coût max", "€", "3750", true)}
        {field("maxWeeklyHours", "Heures max", "h", "200", true)}
      </div>
      <p className="pt-1 text-xs font-semibold uppercase tracking-wide text-muted">Mois</p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {field("targetMonthlySalesHt", "CA HT visé", "€", "60000")}
        {field("maxMonthlyCost", "Coût max", "€", "15000", true)}
        {field("maxMonthlyHours", "Heures max", "h", "810", true)}
      </div>
    </div>
  );
}
