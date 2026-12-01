"use client";
import { useState } from "react";
import { Input, Label, Select } from "@/components/ui/primitives";
import { CATEGORIES, CDD_REASONS, CONTRACT_KINDS, FIXED_TERM, HCR_LEVELS, HCR_STEPS, MEAL_BENEFITS, type ContractKind } from "@/lib/team/hr";

export type ContractValues = Partial<Record<"kind" | "startDate" | "endDate" | "trialEndDate" | "position" | "level" | "step" | "category" | "weeklyHours" | "hourlyRateGross" | "monthlyGross" | "cddReason" | "replacedPerson" | "mealBenefit" | "hireTime", string | null>>;
const dec = (v: string | null | undefined) => (v ? String(Number(v)).replace(".", ",") : "");

/** Champs d'un contrat (ou d'un avenant). `prefix` distingue le contrat initial dans le formulaire de création. */
export function ContractFields({ prefix = "", errors, initial }: { prefix?: string; errors: Record<string, string>; initial?: ContractValues }) {
  const [kind, setKind] = useState<string>(initial?.kind ?? "cdi");
  const [reason, setReason] = useState<string>(initial?.cddReason ?? "");
  const fixed = FIXED_TERM.includes(kind as ContractKind);
  const err = (k: string) => errors[prefix + k] ?? errors[k];
  const f = (k: keyof ContractValues, label: string, props: Record<string, unknown> = {}, required = false) => (
    <div>
      <Label htmlFor={`${prefix}k-${k}`} required={required}>{label}</Label>
      <Input id={`${prefix}k-${k}`} name={prefix + k} defaultValue={["weeklyHours", "hourlyRateGross", "monthlyGross"].includes(k) ? dec(initial?.[k]) : (initial?.[k] ?? "")} aria-invalid={!!err(k)} {...props} />
      {err(k) && <p className="mt-1 text-xs text-danger">{err(k)}</p>}
    </div>
  );
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div>
        <Label htmlFor={`${prefix}k-kind`} required>Type de contrat</Label>
        <Select id={`${prefix}k-kind`} name={prefix + "kind"} value={kind} onChange={(e) => setKind(e.target.value)}>{CONTRACT_KINDS.map((k) => <option key={k.code} value={k.code}>{k.label}</option>)}</Select>
      </div>
      {f("position", "Poste", { placeholder: "Ex. Commis de cuisine, Serveur" }, true)}
      {f("startDate", "Date de début", { type: "date" }, true)}
      {f("hireTime", "Heure d'embauche (DPAE)", { type: "time" })}
      {fixed ? f("endDate", "Date de fin", { type: "date" }, true) : <div />}
      {f("trialEndDate", "Fin de la période d'essai", { type: "date" })}
      {f("weeklyHours", "Durée hebdomadaire (h)", { inputMode: "decimal", placeholder: "Ex. 39" })}
      <div>
        <Label htmlFor={`${prefix}k-level`}>Niveau HCR</Label>
        <Select id={`${prefix}k-level`} name={prefix + "level"} defaultValue={initial?.level ?? ""}><option value="">—</option>{HCR_LEVELS.map((l) => <option key={l}>{l}</option>)}</Select>
      </div>
      <div>
        <Label htmlFor={`${prefix}k-step`}>Échelon</Label>
        <Select id={`${prefix}k-step`} name={prefix + "step"} defaultValue={initial?.step ?? ""}><option value="">—</option>{HCR_STEPS.map((l) => <option key={l}>{l}</option>)}</Select>
      </div>
      <div>
        <Label htmlFor={`${prefix}k-category`}>Statut</Label>
        <Select id={`${prefix}k-category`} name={prefix + "category"} defaultValue={initial?.category ?? "employe"}>{CATEGORIES.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}</Select>
      </div>
      <div>
        <Label htmlFor={`${prefix}k-meal`}>Repas</Label>
        <Select id={`${prefix}k-meal`} name={prefix + "mealBenefit"} defaultValue={initial?.mealBenefit ?? "nature"}>{MEAL_BENEFITS.map((m) => <option key={m.code} value={m.code}>{m.label}</option>)}</Select>
      </div>
      {f("hourlyRateGross", "Taux horaire brut (€)", { inputMode: "decimal" })}
      {f("monthlyGross", "Salaire mensuel brut (€)", { inputMode: "decimal" })}
      {kind === "cdd" || kind === "extra" || kind === "saisonnier" ? (
        <div>
          <Label htmlFor={`${prefix}k-reason`} required={kind === "cdd"}>Motif du recours</Label>
          <Select id={`${prefix}k-reason`} name={prefix + "cddReason"} value={reason} onChange={(e) => setReason(e.target.value)} aria-invalid={!!err("cddReason")}><option value="">—</option>{CDD_REASONS.map((r) => <option key={r.code} value={r.code}>{r.label}</option>)}</Select>
          {err("cddReason") && <p className="mt-1 text-xs text-danger">{err("cddReason")}</p>}
        </div>
      ) : null}
      {reason === "remplacement" && (kind === "cdd" || kind === "extra" || kind === "saisonnier") && f("replacedPerson", "Personne remplacée (nom, poste)", {}, true)}
    </div>
  );
}
