import { describe, expect, it } from "vitest";
import { habitualOutflows, plannedOver, type HabitualFlow, type PastTx } from "@/lib/bank/habitual";
import { indexInvoices, matchTransaction, type InvoiceCandidate } from "@/lib/bank/cash-rules";

const flow = (date: string, amount: string, category: HabitualFlow["category"] = "salaires"): HabitualFlow => ({
  date,
  amount,
  category,
  label: category,
});
const plan = (startDate: string, amount: string, recurrence = "once", category = "salaires") => ({
  category,
  amount,
  startDate,
  recurrence,
  endDate: null,
});
const TODAY = "2026-12-01",
  END = "2027-02-28";
const salaries = [flow("2026-12-28", "-3000.00"), flow("2027-01-28", "-3000.00")];
const kept = (flows: HabitualFlow[], ...plans: ReturnType<typeof plan>[]) =>
  plannedOver(plans, TODAY, END)
    .keep(flows)
    .map((f) => f.date);

describe("flux prévus et sorties habituelles (C19-249)", () => {
  it("une prime ponctuelle n'efface pas les salaires ; un salaire ponctuel remplace celui de son mois", () => {
    expect(kept(salaries, plan("2026-12-20", "-500.00"))).toEqual(["2026-12-28", "2027-01-28"]);
    expect(kept(salaries, plan("2026-12-31", "-3100.00"))).toEqual(["2027-01-28"]);
    // Payé le 4 janvier, il appartient à décembre.
    expect(kept(salaries, plan("2027-01-04", "-3000.00"))).toEqual(["2027-01-28"]);
  });
  it("un flux qui revient remplace l'habitude à partir de son premier mois, pas avant", () => {
    const rents = [flow("2026-12-05", "-2000.00", "loyer"), flow("2027-01-05", "-2000.00", "loyer")];
    expect(kept(rents, plan("2027-01-01", "-2500.00", "monthly", "loyer"))).toEqual(["2026-12-05"]);
    expect(kept(rents, plan("2026-10-01", "-2500.00", "monthly", "loyer"))).toEqual([]);
    expect(plannedOver([plan("2026-10-01", "-1", "monthly", "loyer")], TODAY, END).replaced).toEqual(
      new Set(["loyer"]),
    );
  });
  it("acompte et solde : un flux du montant de l'un ne remplace que lui ; les deux saisis remplacent le mois", () => {
    const two = [flow("2026-12-15", "-1000.00"), flow("2026-12-30", "-2000.00")];
    expect(kept(two, plan("2026-12-15", "-1000.00"))).toEqual(["2026-12-30"]);
    expect(kept(two, plan("2026-12-15", "-1000.00"), plan("2026-12-30", "-2000.00"))).toEqual([]);
  });
  it("une entrée d'argent ou un flux hors période ne remplace rien", () => {
    expect(kept(salaries, plan("2026-12-20", "3000.00"), plan("2027-06-20", "-3000.00"))).toHaveLength(2);
  });
});

describe("loyer trimestriel (C19-250)", () => {
  const tx = (date: string, amount: string, category: string | null): PastTx => ({
    date,
    amount,
    category,
    invoiced: false,
  });
  const rents = [tx("2026-04-01", "-6000.00", "loyer"), tx("2026-07-01", "-6000.00", "loyer")];
  it("arrêté depuis plus d'un mois : plus prévu ; en retard de quelques jours : encore dû", () => {
    const read = (last: string) => habitualOutflows([...rents, tx(last, "10.00", null)], last, "2026-12-31", new Set());
    expect(read("2026-11-15")).toEqual([]);
    expect(read("2026-10-10").map((f) => f.date)).toEqual(["2026-10-10"]);
    expect(read("2026-09-10").map((f) => f.date)).toEqual(["2026-10-01"]);
  });
});

describe("paiement de fin de mois (C19-254)", () => {
  const paid = (...dates: string[]): PastTx[] => [
    { date: "2026-08-01", amount: "1.00", category: null, invoiced: false },
    ...dates.map((date) => ({ date, amount: "-900.00", category: "salaires", invoiced: false })),
  ];
  const next = (dates: string[], today: string, end: string) =>
    habitualOutflows(paid(...dates), today, end, new Set()).map((f) => f.date);
  it("31 octobre puis 30 novembre : le 31 décembre ; le 30 de chaque mois reste le 30", () => {
    expect(next(["2026-10-31", "2026-11-30"], "2026-12-10", "2027-01-31")).toEqual(["2026-12-31", "2027-01-31"]);
    expect(next(["2026-10-30", "2026-11-30"], "2026-12-10", "2027-01-31")).toEqual(["2026-12-30", "2027-01-30"]);
  });
});

describe("factures du même montant chez le même tiers (C19-251)", () => {
  const inv = (ref: string, date: string, thirdParty: string | null): InvoiceCandidate => ({
    ref,
    source: "pennylane_supplier",
    label: ref,
    number: null,
    amount: "2000.00",
    date,
    dueDate: null,
    thirdParty,
  });
  const match = (...xs: InvoiceCandidate[]) => {
    const m = matchTransaction(
      { amount: "-2000.00", date: "2026-11-05", label: "PRLV 4412", category: "loyer" },
      indexInvoices(xs),
      [],
      new Set(),
    );
    return m?.kind === "invoice" ? `${m.invoice.ref} ${m.confidence}` : null;
  };
  it("la plus proche en date, dite probable ; deux tiers différents : jamais deviné", () => {
    expect(match(inv("oct", "2026-10-01", "SCI Mur"), inv("nov", "2026-11-01", "SCI Mur"))).toBe("nov probable");
    expect(match(inv("oct", "2026-10-01", "SCI Mur"), inv("nov", "2026-11-01", "Autre"))).toBeNull();
    expect(match(inv("oct", "2026-10-01", null), inv("nov", "2026-11-01", null))).toBeNull();
  });
});
