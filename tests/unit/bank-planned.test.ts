import { describe, expect, it } from "vitest";
import { plannedFlows } from "@/lib/bank/planned";
import { type PastTx } from "@/lib/bank/habitual";

const TODAY = "2026-12-28";
const op = (date: string, amount: string, category = "loyer"): PastTx => ({ date, amount, category, invoiced: false });
const plan = (startDate: string, amount: string, category = "loyer", recurrence = "monthly") => ({
  label: category === "loyer" ? "Loyer" : "Autre",
  category,
  amount,
  startDate,
  recurrence,
  endDate: null,
});
const run = (items: ReturnType<typeof plan>[], past: PastTx[], end = "2027-01-26") => {
  const p = plannedFlows(items, past, TODAY, end);
  return { flows: p.flows.map((f) => [f.date, f.item.amount, f.late]), notes: p.notes };
};

describe("flux prévu déjà passé en banque (C12-182)", () => {
  it("payé le jour même ou la veille d'un week-end : il n'est plus compté, le mois suivant reste", () => {
    const paid = run(
      [plan("2026-10-28", "-2500.00")],
      [op("2026-11-28", "-2500.00"), op(TODAY, "-2500.00")],
      "2027-02-10",
    );
    expect(paid.flows).toEqual([["2027-01-28", "-2500.00", null]]);
    expect(paid.notes).toEqual(["« Loyer », prévu le 28/12/2026, est déjà passé en banque : il n'est plus compté."]);
    expect(run([plan("2026-12-30", "-2500.00")], [op("2026-12-27", "-2480.00")]).flows).toEqual([]);
  });
  it("un salaire versé personne par personne règle le total prévu", () => {
    const past = [op(TODAY, "-1400.00", "salaires"), op(TODAY, "-1600.00", "salaires")];
    expect(run([plan(TODAY, "-3000.00", "salaires", "once")], past).flows).toEqual([]);
  });
  it("le paiement de novembre ne règle pas décembre, ni une autre sortie du même montant", () => {
    expect(
      run([plan("2026-11-28", "-2500.00")], [op("2026-11-30", "-2500.00"), op(TODAY, "-40.00", "energie")]).flows,
    ).toEqual([[TODAY, "-2500.00", null]]);
    expect(run([plan(TODAY, "-2500.00")], [op(TODAY, "-2500.00", "salaires")]).flows).toHaveLength(1);
    // Deux flux du même montant, un seul paiement : l'autre reste à compter.
    expect(
      run(
        [plan(TODAY, "-90.00", "energie", "once"), plan(TODAY, "-90.00", "energie", "once")],
        [op(TODAY, "-90.00", "energie")],
      ).flows,
    ).toHaveLength(1);
  });
  it("hors loyer, salaires, cotisations et emprunt, seul le montant exact compte", () => {
    const past = [op(TODAY, "-310.00", "fournisseurs")];
    expect(run([plan(TODAY, "-300.00", "fournisseurs", "once")], past).flows).toHaveLength(1);
    expect(run([plan(TODAY, "-310.00", "fournisseurs", "once")], past).flows).toHaveLength(0);
  });
});

describe("sortie prévue depuis la dernière opération lue (C12-183)", () => {
  const read = [op("2026-12-22", "-40.00", "energie")];
  it("comptée dès aujourd'hui, une seule fois, et dite", () => {
    const p = run([plan("2026-10-25", "-2500.00")], read);
    expect(p.flows).toEqual([
      [TODAY, "-2500.00", "2026-12-25"],
      ["2027-01-25", "-2500.00", null],
    ]);
    expect(p.notes).toEqual([
      "« Loyer », prévu le 25/12/2026, n'est pas encore lu en banque : compté dès aujourd'hui.",
    ]);
  });
  it("une entrée pas encore lue n'est pas comptée, mais elle est dite", () => {
    const p = run([plan("2026-12-24", "800.00", "ventes_autres", "once")], read);
    expect(p.flows).toEqual([]);
    expect(p.notes[0]).toContain("cette entrée n'est pas comptée");
  });
  it("déjà lue, date dépassée avant la dernière lecture, relevé de plus d'un mois ou aucune opération : rien à rattraper", () => {
    expect(run([plan("2026-12-20", "-2500.00", "loyer", "once")], read).flows).toEqual([]);
    expect(run([plan("2026-12-25", "-2500.00", "loyer", "once")], [op("2026-11-20", "-1.00")]).flows).toEqual([]);
    expect(run([plan("2026-12-25", "-2500.00", "loyer", "once")], []).flows).toEqual([]);
    expect(run([plan("2026-10-25", "-2500.00")], []).flows).toEqual([["2027-01-25", "-2500.00", null]]);
  });
});
