import { describe, expect, it } from "vitest";
import { plannedOver, type HabitualFlow } from "@/lib/bank/habitual";

const flow = (date: string, amount: string, category: HabitualFlow["category"] = "salaires"): HabitualFlow => ({
  date,
  amount,
  category,
  label: category,
});
const plan = (startDate: string, amount: string, category = "salaires", recurrence = "once") => ({
  category,
  amount,
  startDate,
  recurrence,
  endDate: null,
});
const run = (flows: HabitualFlow[], ...plans: ReturnType<typeof plan>[]) => {
  const p = plannedOver(plans, "2026-12-01", "2027-02-28");
  return { kept: p.keep(flows).map((f) => f.date), notes: p.notes.map((n) => n.replace(/[\u202f\u00a0]/g, " ")) };
};
const pay = [flow("2026-12-28", "-3000.00")];

describe("13e mois, primes et salaire habituel (C19-258)", () => {
  it("un 13e mois ou deux primes à une autre date s'ajoutent, et l'écran le dit", () => {
    expect(run(pay, plan("2026-12-20", "-3000.00"))).toEqual({
      kept: ["2026-12-28"],
      notes: [
        "Salaires : 3 000,00 € saisis le 20/12/2026 s'ajoutent aux 3 000,00 € habituels du 28/12/2026. Si c'est le même paiement, saisissez-le à la date et au montant habituels.",
      ],
    });
    expect(run(pay, plan("2026-12-15", "-1300.00"), plan("2026-12-18", "-1300.00")).kept).toEqual(["2026-12-28"]);
    expect(run(pay, plan("2026-12-20", "-500.00"))).toEqual({ kept: ["2026-12-28"], notes: [] });
  });
  it("le même jour, il remplace, et l'écran dit comment garder les deux", () => {
    const one = run(pay, plan("2026-12-28", "-3000.00"));
    expect(one.kept).toEqual([]);
    expect(one.notes).toEqual([
      "Salaires : 3 000,00 € saisis le 28/12/2026 remplacent les 3 000,00 € habituels du 28/12/2026. Si c'est un paiement en plus, saisissez aussi les 3 000,00 €.",
    ]);
    // Les deux saisis : le mois compte 6 000 €, tous saisis.
    expect(run(pay, plan("2026-12-28", "-3000.00"), plan("2026-12-28", "-3000.00"))).toEqual({
      kept: [],
      notes: ["Salaires : 6 000,00 € saisis le 28/12/2026 remplacent les 3 000,00 € habituels du 28/12/2026."],
    });
  });
  it("salaires saisis personne par personne : ils remplacent le total du mois", () => {
    expect(run(pay, plan("2026-12-28", "-1500.00"), plan("2026-12-31", "-1500.00")).kept).toEqual([]);
  });
  it("loyer payé plus tard, ou salaire en retard : le même paiement, pas deux", () => {
    expect(run([flow("2026-12-05", "-2000.00", "loyer")], plan("2026-12-26", "-2000.00", "loyer")).kept).toEqual([]);
    expect(run([{ ...pay[0]!, date: "2026-12-08", late: true }], plan("2026-12-22", "-3000.00")).kept).toEqual([]);
  });
});

describe("flux qui revient, plus petit que l'habitude remplacée (C19-259)", () => {
  const rows = ["2026-12", "2027-01", "2027-02", "2027-03", "2027-04"].map((m) => flow(`${m}-28`, "-3000.00"));
  const notes = (amount: string) =>
    plannedOver([plan("2026-12-28", amount, "salaires", "monthly")], "2026-12-01", "2027-02-28")
      .smaller(rows, "2027-07-19")
      .map((n) => n.replace(/[\u202f\u00a0]/g, " "));
  it("200 € par mois à la place de 3 000 € : dit ; 2 900 € : rien", () => {
    expect(notes("-200.00")).toEqual([
      "Salaires : 200,00 € par mois saisis dans Flux prévus remplacent 3 000,00 € habituels. Si c'est un paiement en plus, saisissez aussi les paiements habituels.",
    ]);
    expect(notes("-2900.00")).toEqual([]);
  });
});
