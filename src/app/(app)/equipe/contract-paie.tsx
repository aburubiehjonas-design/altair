"use client";
/** Durée, taux horaire et salaire mensuel d'un contrat. */
import { heuresSaisies } from "@/lib/format/heures-saisies";
import { Input, Label } from "@/components/ui/primitives";
import type { Contrat } from "./contract-etat";

export function DureeEtSalaire({ c }: { c: Contrat }) {
  const { prefix, pay, onPay, err, applyMinimum } = c;
  const payField = (k: "weeklyHours" | "hourlyRateGross" | "monthlyGross", label: string, placeholder?: string) => (
    <div>
      <Label htmlFor={`${prefix}k-${k}`}>{label}</Label>
      <Input
        id={`${prefix}k-${k}`}
        name={prefix + k}
        value={pay[k]}
        onChange={(e) => onPay(k, e.target.value)}
        inputMode="decimal"
        placeholder={placeholder}
        aria-invalid={!!err(k)}
      />
      {err(k) && <p className="mt-1 text-xs text-danger">{err(k)}</p>}
    </div>
  );
  return (
    <>
      <div className="sm:col-span-2">
        <Label htmlFor={`${prefix}k-weeklyHours`} required>
          Heures du contrat par semaine
        </Label>
        <div className="flex flex-wrap items-center gap-2">
          {["35", "39", "42"].map((h) => (
            <button
              key={h}
              type="button"
              onClick={() => onPay("weeklyHours", h)}
              data-hours={h}
              aria-pressed={heuresSaisies(pay.weeklyHours) === h}
              className={`h-11 rounded-btn border px-4 text-sm font-semibold touch-manipulation ${heuresSaisies(pay.weeklyHours) === h ? "border-accent bg-accent text-white" : "border-border bg-surface text-fg hover:bg-surface-2"}`}
            >
              {h} h
            </button>
          ))}
          <Input
            id={`${prefix}k-weeklyHours`}
            name={prefix + "weeklyHours"}
            value={pay.weeklyHours}
            onChange={(e) => onPay("weeklyHours", e.target.value)}
            inputMode="decimal"
            placeholder="Autre"
            aria-label="Autre durée (heures par semaine)"
            aria-invalid={!!err("weeklyHours")}
            className="w-28"
          />
        </div>
        {err("weeklyHours") && <p className="mt-1 text-xs text-danger">{err("weeklyHours")}</p>}
      </div>
      <div>
        <div className="flex items-end justify-between gap-2">
          <Label htmlFor={`${prefix}k-hourlyRateGross`}>Taux horaire brut (€)</Label>
          <button
            type="button"
            onClick={applyMinimum}
            data-smic-button
            className="mb-1.5 rounded-full border border-accent/40 bg-accent-soft/50 px-2.5 py-0.5 text-xs font-semibold text-accent hover:bg-accent-soft touch-manipulation"
          >
            SMIC
          </button>
        </div>
        <Input
          id={`${prefix}k-hourlyRateGross`}
          name={prefix + "hourlyRateGross"}
          value={pay.hourlyRateGross}
          onChange={(e) => onPay("hourlyRateGross", e.target.value)}
          inputMode="decimal"
          aria-invalid={!!err("hourlyRateGross")}
        />
        {err("hourlyRateGross") && <p className="mt-1 text-xs text-danger">{err("hourlyRateGross")}</p>}
      </div>
      {payField("monthlyGross", "Salaire mensuel brut (€)")}
    </>
  );
}
