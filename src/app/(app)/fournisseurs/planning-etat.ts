"use client";
/** Planning fournisseurs : jours, délai, heure limite, franco et note d'une ligne, enregistrés à chaque geste. */
import { useState, useTransition } from "react";
import { normalizeDays, orderWeekdays } from "@/lib/purchasing/order-day";
import { savePlanningTermsAction, toggleDeliveryDayAction } from "./actions";
import { francoOf, type Franco, type FrancoUnit } from "@/lib/purchasing/franco";
import { envoiSansCoupure, GESTE_COUPURE } from "@/lib/web/coupure-reseau";

/** « 200.0000 » → « 200 », « 150.5000 » → « 150,50 » (saisie française, sans flottant). */
const francoText = (v: string | null) => {
  if (!v) return "";
  const [int, dec = ""] = v.split(".");
  const d = dec.replace(/0+$/, "");
  return d ? `${int},${d.padEnd(2, "0").slice(0, 2)}` : int!;
};

export type LigneFournisseur = {
  supplierId: string;
  supplierName: string;
  initialDays: number[];
  initialLeadTimeDays: number | null;
  initialCutoff: string | null;
  initialFranco: Franco | null;
  orderNote: string | null;
  todayW: number;
  canEdit: boolean;
};

export function usePlanningLigne({
  supplierId,
  initialDays,
  initialLeadTimeDays,
  initialCutoff,
  initialFranco,
  orderNote,
}: LigneFournisseur) {
  const [days, setDays] = useState<number[]>(normalizeDays(initialDays));
  const [leadTimeDays, setLead] = useState<number | null>(initialLeadTimeDays);
  const [cutoff, setCutoff] = useState<string | null>(initialCutoff);
  const [savedCutoff, setSavedCutoff] = useState<string | null>(initialCutoff);
  const [franco, setFranco] = useState<string>(francoText(initialFranco?.min ?? null));
  const [savedFranco, setSavedFranco] = useState<string>(francoText(initialFranco?.min ?? null));
  const [unit, setUnit] = useState<FrancoUnit>(initialFranco?.unit ?? "eur");
  const [savedUnit, setSavedUnit] = useState<FrancoUnit>(initialFranco?.unit ?? "eur");
  const [note, setNote] = useState<string>(orderNote ?? "");
  const [savedNote, setSavedNote] = useState<string>(orderNote ?? "");
  const [error, setError] = useState<string | null>(null);
  const [termsError, setTermsError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [termsPending, startTerms] = useTransition();
  const lead = Math.max(0, leadTimeDays ?? 1);

  const saveTerm = (
    field: "minOrderHt" | "leadTimeDays" | "orderCutoff" | "orderNote",
    value: string,
    rollback: () => void,
    francoUnit?: FrancoUnit,
  ) => {
    setTermsError(null);
    setSaved(null);
    startTerms(async () => {
      const r = await envoiSansCoupure(savePlanningTermsAction(supplierId, field, value, francoUnit), {
        ok: false as const,
        error: GESTE_COUPURE,
      });
      if (!r.ok) {
        rollback();
        setTermsError(r.error);
        return;
      }
      setLead(r.leadTimeDays);
      setCutoff(r.orderCutoff);
      setSavedCutoff(r.orderCutoff);
      const fr = francoOf(r),
        f = francoText(fr?.min ?? null);
      setFranco(f);
      setSavedFranco(f);
      if (fr) {
        setUnit(fr.unit);
        setSavedUnit(fr.unit);
      } else if (field === "minOrderHt" && francoUnit) setSavedUnit(francoUnit);
      setNote(r.orderNote ?? "");
      setSavedNote(r.orderNote ?? "");
      setSaved(field);
    });
  };
  const all = !days.length;
  const orders = new Set(orderWeekdays({ deliveryDays: days, cutoff, leadTimeDays }));

  const toggle = (day: number, on: boolean) => {
    const saved = days;
    setError(null);
    setDays(
      on
        ? normalizeDays([...(all ? [1, 2, 3, 4, 5, 6, 7] : days), day])
        : (all ? [1, 2, 3, 4, 5, 6, 7] : days).filter((d) => d !== day),
    );
    start(async () => {
      const r = await envoiSansCoupure(toggleDeliveryDayAction(supplierId, day, on), {
        ok: false as const,
        error: GESTE_COUPURE,
      });
      if (r.ok) setDays(r.days);
      else {
        setDays(saved);
        setError(r.error);
      }
    });
  };

  const prevLead = leadTimeDays,
    prevFranco = savedFranco,
    prevNote = savedNote,
    prevUnit = savedUnit;
  return {
    days,
    leadTimeDays,
    setLead,
    cutoff,
    setCutoff,
    savedCutoff,
    franco,
    setFranco,
    unit,
    setUnit,
    note,
    setNote,
    savedNote,
    error,
    termsError,
    saved,
    pending,
    termsPending,
    lead,
    saveTerm,
    all,
    orders,
    toggle,
    prevLead,
    prevFranco,
    prevNote,
    prevUnit,
  };
}
export type Ligne = ReturnType<typeof usePlanningLigne> & { supplierName: string; canEdit: boolean };

export const field =
  "h-9 rounded-lg border border-border bg-surface px-2 text-sm font-medium shadow-xs focus:border-accent focus:outline-none disabled:opacity-60";
