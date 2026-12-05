"use client";
import { useState } from "react";
import { Input, Label, Select } from "@/components/ui/primitives";
import { hourlyFromMonthly, monthlyFromHourly } from "@/lib/team/salary";
import { HCR_GRID_REFERENCE, SMIC_REFERENCE, minimumHourlyOn } from "@/lib/team/minimum-wage";
import { CATEGORIES, CDD_REASONS, CONTRACT_KINDS, FIXED_TERM, HCR_LEVELS, HCR_STEPS, MEAL_BENEFITS, type ContractKind } from "@/lib/team/hr";

export type ContractValues = Partial<Record<"kind" | "startDate" | "endDate" | "trialEndDate" | "position" | "level" | "step" | "category" | "weeklyHours" | "hourlyRateGross" | "monthlyGross" | "cddReason" | "replacedPerson" | "mealBenefit" | "hireTime", string | null>>;
const dec = (v: string | null | undefined) => (v ? String(Number(v)).replace(".", ",") : "");

/** Champs d'un contrat (ou d'un avenant). `prefix` distingue le contrat initial dans le formulaire de création. */
export function ContractFields({ prefix = "", errors, initial }: { prefix?: string; errors: Record<string, string>; initial?: ContractValues }) {
  const [kind, setKind] = useState<string>(initial?.kind ?? "cdi");
  const [reason, setReason] = useState<string>(initial?.cddReason ?? "");
  const fixed = FIXED_TERM.includes(kind as ContractKind);
  // Salaire mensuel brut ⇄ taux horaire brut (FIN-PAYROLL-012) : remplir l'un calcule l'autre selon la durée hebdomadaire.
  const [pay, setPay] = useState({ weeklyHours: dec(initial?.weeklyHours), hourlyRateGross: dec(initial?.hourlyRateGross), monthlyGross: dec(initial?.monthlyGross) });
  const raw = (v: string) => v.replace(/[\s €]/g, "").replace(",", ".");
  // Taux : zéros finaux retirés (12,0000 → 12 ; 11,8800 → 11,88) ; salaire : deux décimales.
  const fr = (v: string | null) => (v ? (v.split(".")[1]?.length === 4 ? v.replace(/0+$/, "").replace(/\.$/, "") : v).replace(".", ",") : "");
  const onPay = (k: "weeklyHours" | "hourlyRateGross" | "monthlyGross", v: string) => {
    const next = { ...pay, [k]: v };
    // Taux ou salaire saisi avant la durée : 35 h par défaut (affiché et modifiable), pour que le calcul se fasse aussitôt.
    if (k !== "weeklyHours" && v.trim() && !next.weeklyHours.trim()) next.weeklyHours = "35";
    const w = raw(next.weeklyHours);
    if (k === "monthlyGross") next.hourlyRateGross = v.trim() ? fr(hourlyFromMonthly(raw(v), w)) || next.hourlyRateGross : "";
    else if (k === "hourlyRateGross") next.monthlyGross = v.trim() ? fr(monthlyFromHourly(raw(v), w)) || next.monthlyGross : "";
    else if (next.hourlyRateGross) next.monthlyGross = fr(monthlyFromHourly(raw(next.hourlyRateGross), w)) || next.monthlyGross;
    setPay(next);
  };
  const payField = (k: "weeklyHours" | "hourlyRateGross" | "monthlyGross", label: string, placeholder?: string) => (
    <div>
      <Label htmlFor={`${prefix}k-${k}`}>{label}</Label>
      <Input id={`${prefix}k-${k}`} name={prefix + k} value={pay[k]} onChange={(e) => onPay(k, e.target.value)} inputMode="decimal" placeholder={placeholder} aria-invalid={!!err(k)} />
      {err(k) && <p className="mt-1 text-xs text-danger">{err(k)}</p>}
    </div>
  );
  const err = (k: string) => errors[prefix + k] ?? errors[k];
  // Bouton « SMIC » : taux horaire minimum (SMIC ou minimum HCR du niveau et de l'échelon, le plus élevé) à la date de début.
  const [minNote, setMinNote] = useState<string | null>(null);
  const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
  const applyMinimum = () => {
    const val = (k: string) => (document.getElementById(`${prefix}k-${k}`) as HTMLInputElement | HTMLSelectElement | null)?.value ?? "";
    const start = /^\d{4}-\d{2}-\d{2}$/.test(val("startDate")) ? val("startDate") : today();
    const level = val("level"); const step = val("step");
    const m = minimumHourlyOn(level, step, start);
    if (!m) { setMinNote("Aucun montant connu à cette date : saisissez le taux à la main."); return; }
    onPay("hourlyRateGross", fr(m.hourlyGross));
    const d = start.split("-").reverse().join("/");
    const eur = (x: string) => `${x.replace(".", ",")} €`;
    setMinNote(m.source === "hcr"
      ? `Minimum HCR niveau ${level} échelon ${step} au ${d} : ${eur(m.hourlyGross)} (au-dessus du SMIC${m.smic ? ` de ${eur(m.smic)}` : ""}).`
      : `SMIC horaire brut au ${d} : ${eur(m.hourlyGross)}${m.hcr ? ` (le minimum HCR niveau ${level} échelon ${step}, ${eur(m.hcr)}, est en dessous : le SMIC s'applique)` : level && step ? "" : " ; choisissez le niveau et l'échelon HCR pour appliquer la grille"}.`);
  };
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
      {fixed ? f("endDate", "Date de fin", { type: "date" }, true) : <div className="hidden" />}
      {f("trialEndDate", "Fin de la période d'essai", { type: "date" })}
      {payField("weeklyHours", "Durée hebdomadaire (h)", "Ex. 39")}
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
      <div>
        <div className="flex items-end justify-between gap-2">
          <Label htmlFor={`${prefix}k-hourlyRateGross`}>Taux horaire brut (€)</Label>
          <button type="button" onClick={applyMinimum} data-smic-button
            className="mb-1.5 rounded-full border border-accent/40 bg-accent-soft/50 px-2.5 py-0.5 text-[11px] font-semibold text-accent hover:bg-accent-soft touch-manipulation">SMIC</button>
        </div>
        <Input id={`${prefix}k-hourlyRateGross`} name={prefix + "hourlyRateGross"} value={pay.hourlyRateGross} onChange={(e) => onPay("hourlyRateGross", e.target.value)} inputMode="decimal" aria-invalid={!!err("hourlyRateGross")} />
        {err("hourlyRateGross") && <p className="mt-1 text-xs text-danger">{err("hourlyRateGross")}</p>}
        {minNote && <p className="mt-1 text-[11px] text-muted" role="status" data-smic-note>{minNote}</p>}
      </div>
      {payField("monthlyGross", "Salaire mensuel brut (€)")}
      <p className="text-[11px] text-muted sm:col-span-2">Remplir le taux horaire calcule le salaire mensuel, et inversement : durée × 52 ÷ 12 (35 h = 151,67 h), heures au-delà de 35 h majorées selon la convention HCR (+10 % de la 36e à la 39e, +20 % de la 40e à la 43e, +50 % au-delà ; 39 h = 170,73 h payées). Bouton « SMIC » : SMIC ou minimum de la grille HCR (le plus élevé) à la date de début, montants vérifiés le {SMIC_REFERENCE.verifiedOn.split("-").reverse().join("/")} ({HCR_GRID_REFERENCE.source}). À valider par l&apos;expert-comptable.</p>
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
