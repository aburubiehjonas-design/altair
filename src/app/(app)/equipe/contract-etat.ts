"use client";
/** Champs d'un contrat : poste, classification et salaire, calculés l'un par l'autre (voir `contract-fields.tsx`). */
import { typedNumber } from "@/lib/format/nombre-saisi";
import { heuresSaisies } from "@/lib/format/heures-saisies";
import { useState } from "react";
import { hourlyFromMonthly, monthlyFromHourly } from "@/lib/team/salary";
import { minimumHourlyOn, tauxAPreremplir, tauxSaisi } from "@/lib/team/minimum-wage";
import { FIXED_TERM, hcrPosition, type ContractKind } from "@/lib/team/hr";

export type ContractValues = Partial<
  Record<
    | "kind"
    | "startDate"
    | "endDate"
    | "trialEndDate"
    | "position"
    | "level"
    | "step"
    | "category"
    | "weeklyHours"
    | "hourlyRateGross"
    | "monthlyGross"
    | "cddReason"
    | "replacedPerson"
    | "partTimeSchedule"
    | "internTutor"
    | "internPlace"
    | "mealBenefit"
    | "hireTime",
    string | null
  >
>;
export const dec = (v: string | null | undefined) => (v ? String(Number(v)).replace(".", ",") : "");

export function useContrat(prefix: string, errors: Record<string, string>, initial: ContractValues | undefined) {
  const [kind, setKind] = useState<string>(initial?.kind ?? "cdi");
  const [reason, setReason] = useState<string>(initial?.cddReason ?? "");
  const fixed = FIXED_TERM.includes(kind as ContractKind);
  // Poste choisi dans la liste : niveau, échelon et statut HCR préremplis (modifiables).
  const [cls, setCls] = useState({
    position: initial?.position ?? "",
    level: initial?.level ?? "",
    step: initial?.step ?? "",
    category: initial?.category ?? "employe",
  });
  const locked = hcrPosition(cls.position);
  const [proposed, setProposed] = useState("");
  const pickPosition = (v: string) => {
    const p = hcrPosition(v);
    setCls(p ? { position: v, level: p.level, step: p.step, category: p.category } : { ...cls, position: v });
    if (p) proposer(kind, p, (document.getElementById(`${prefix}k-startDate`) as HTMLInputElement | null)?.value ?? "");
  };
  // Taux horaire prérempli au minimum, modifiable : il suit le poste, la date de début et le type de contrat.
  const proposer = (genre: string, p: { level: string; step: string }, start: string) => {
    const taux = tauxAPreremplir({
      kind: genre,
      level: p.level,
      step: p.step,
      start,
      today: today(),
      hourly: pay.hourlyRateGross,
      monthly: pay.monthlyGross,
      proposed,
    });
    if (taux === null || taux === pay.hourlyRateGross) return;
    onPay("hourlyRateGross", taux);
    setProposed(taux);
  };
  const pickKind = (next: string) => {
    // Dirigeant ⇄ salarié : le poste de l'autre liste ne convient plus.
    const autreListe = (next === "dirigeant") !== (kind === "dirigeant");
    if (autreListe) setCls({ ...cls, position: "", level: "", step: "" });
    setKind(next);
    if (locked)
      proposer(next, locked, (document.getElementById(`${prefix}k-startDate`) as HTMLInputElement | null)?.value ?? "");
  };
  // Seul un minimum déjà proposé suit la date : un taux vidé exprès reste vide.
  const pickStart = (start: string) => {
    if (locked && proposed) proposer(kind, locked, start);
  };
  // Salaire mensuel brut ⇄ taux horaire brut (FIN-PAYROLL-012) : remplir l'un calcule l'autre selon la durée hebdomadaire.
  const [pay, setPay] = useState({
    weeklyHours: dec(initial?.weeklyHours),
    hourlyRateGross: dec(initial?.hourlyRateGross),
    monthlyGross: dec(initial?.monthlyGross),
  });
  const raw = typedNumber;
  // Taux : zéros finaux retirés (12,0000 → 12 ; 11,8800 → 11,88) ; salaire : deux décimales.
  const fr = (v: string | null) => (v ? tauxSaisi(v) : "");
  const onPay = (k: "weeklyHours" | "hourlyRateGross" | "monthlyGross", v: string) => {
    const next = { ...pay, [k]: v };
    // Taux ou salaire saisi avant la durée : 35 h par défaut (affiché et modifiable), pour que le calcul se fasse aussitôt.
    if (k !== "weeklyHours" && v.trim() && !next.weeklyHours.trim()) next.weeklyHours = "35";
    const w = heuresSaisies(next.weeklyHours);
    if (k === "monthlyGross")
      next.hourlyRateGross = v.trim() ? fr(hourlyFromMonthly(raw(v), w)) || next.hourlyRateGross : "";
    else if (k === "hourlyRateGross")
      next.monthlyGross = v.trim() ? fr(monthlyFromHourly(raw(v), w)) || next.monthlyGross : "";
    else if (next.hourlyRateGross)
      next.monthlyGross = fr(monthlyFromHourly(raw(next.hourlyRateGross), w)) || next.monthlyGross;
    setPay(next);
  };
  const err = (k: string) => errors[prefix + k] ?? errors[k];
  // Bouton « SMIC » : taux horaire minimum (SMIC ou minimum HCR du niveau et de l'échelon, le plus élevé) à la date de début.
  const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
  const applyMinimum = () => {
    const val = (k: string) =>
      (document.getElementById(`${prefix}k-${k}`) as HTMLInputElement | HTMLSelectElement | null)?.value ?? "";
    const start = /^\d{4}-\d{2}-\d{2}$/.test(val("startDate")) ? val("startDate") : today();
    const m = minimumHourlyOn(val("level"), val("step"), start);
    if (!m) return;
    onPay("hourlyRateGross", fr(m.hourlyGross));
    setProposed(fr(m.hourlyGross));
  };
  return {
    prefix,
    initial,
    kind,
    pickKind,
    pickStart,
    reason,
    setReason,
    fixed,
    cls,
    setCls,
    locked,
    pickPosition,
    pay,
    onPay,
    err,
    applyMinimum,
  };
}
export type Contrat = ReturnType<typeof useContrat>;
