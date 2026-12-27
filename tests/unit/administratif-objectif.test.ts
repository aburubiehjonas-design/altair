/** v0.805 : objectif du mois découpé, écarts expliqués, phrases du bilan. Chiffres inventés pour le test. */
import { describe, expect, it } from "vitest";
import {
  weekState,
  amountInput,
  coversFor,
  datedNotes,
  daysBetween,
  explainGap,
  growth,
  isoWeekday,
  monthInsights,
  rankedWeeks,
  monthPeriod,
  ofMonth,
  payrollGap,
  shiftMonth,
  slotOf,
  spreadGoal,
  totalsOf,
  weekInsights,
  weekdayProfile,
  weeksOfMonth,
  type DayGoal,
  type DaySales,
  shareOf,
  percent,
} from "@/lib/administratif/objectives";
import { heatLevel, notesText, priorities } from "@/lib/administratif/objective-pdf";
import type { MonthReview, ObjectiveMonth } from "@/lib/services/administratif/administratif-objectifs";
import { D } from "@/lib/finance";

const sales = (date: string, ttc: string): DaySales => ({ date, ttc, ht: ttc, covers: 10, status: "real_unvalidated" });
// Huit semaines avant décembre 2026 : fermé le dimanche, le samedi vaut deux jours.
const history = daysBetween("2026-10-06", "2026-11-30")
  .filter((d) => isoWeekday(d) !== 7)
  .map((d) => sales(d, isoWeekday(d) === 6 ? "2000" : "1000"));
const day = (date: string, goal: string | null, sold: string | null, covers: number | null = 10): DayGoal => ({
  date,
  goal,
  closed: false,
  labels: [],
  sales: sold,
  salesHt: sold,
  covers: sold === null ? null : covers,
});

describe("Mois découpé", () => {
  it("les semaines suivent le calendrier, coupées au 1er et au dernier jour", () => {
    expect(weeksOfMonth("2026-12")).toEqual([
      { from: "2026-12-01", to: "2026-12-06" },
      { from: "2026-12-07", to: "2026-12-13" },
      { from: "2026-12-14", to: "2026-12-20" },
      { from: "2026-12-21", to: "2026-12-27" },
      { from: "2026-12-28", to: "2026-12-31" },
    ]);
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(monthPeriod("2028-02").to).toBe("2028-02-29");
    expect([ofMonth("2026-10"), ofMonth("2026-12")]).toEqual(["d'octobre", "de décembre"]);
  });
  it("la somme des jours vaut l'objectif au centime, le jour fermé d'habitude reste à zéro", () => {
    const p = weekdayProfile(history);
    expect(p.known).toBe(true);
    expect(p.average[6]).toBeNull();
    const d = spreadGoal("2026-12", "100000.01", p, new Map());
    expect([...d.values()].reduce((a, x) => a.plus(x.goal!), new D(0)).toFixed(2)).toBe("100000.01");
    expect(d.get("2026-12-06")).toMatchObject({ goal: "0.00", closed: true });
    expect(new D(d.get("2026-12-05")!.goal!).div(d.get("2026-12-04")!.goal!).toFixed(3)).toBe("2.000");
  });
  it("fermeture saisie et événement déplacent l'objectif, sans changer le total", () => {
    const note = { date: "", closed: false, labels: [], impacts: [] };
    const d = spreadGoal(
      "2026-12",
      "50000",
      weekdayProfile(history),
      new Map([
        ["2026-12-25", { ...note, closed: true }],
        ["2026-12-31", { ...note, impacts: ["50"] }],
      ]),
    );
    expect(d.get("2026-12-25")).toMatchObject({ goal: "0.00", closed: true });
    expect(new D(d.get("2026-12-31")!.goal!).div(d.get("2026-12-30")!.goal!).toFixed(2)).toBe("1.50");
    expect([...d.values()].reduce((a, x) => a.plus(x.goal!), new D(0)).toFixed(2)).toBe("50000.00");
  });
  it("moins de deux semaines de ventes : les jours comptent pareil, et c'est dit", () => {
    const p = weekdayProfile(history.slice(0, 5));
    expect(p.known).toBe(false);
    expect(spreadGoal("2026-12", "3100", p, new Map()).get("2026-12-06")!.goal).toBe("100.00");
    expect(spreadGoal("2026-12", null, p, new Map()).get("2026-12-06")!.goal).toBeNull();
  });
});

describe("Écarts", () => {
  it("une vente absente reste absente, jamais zéro", () => {
    expect(totalsOf([day("2026-12-01", "100", null)])).toMatchObject({
      sales: null,
      gap: null,
      silent: ["2026-12-01"],
    });
    expect(totalsOf([day("2026-12-01", null, "80")])).toMatchObject({ goal: null, gap: null, pct: null });
    expect(totalsOf([day("2026-12-01", "100", "80", null)]).covers).toBeNull();
    expect(growth("10", null)).toBeNull();
  });
  it("couverts et couvert moyen expliquent tout l'écart", () => {
    const t = totalsOf([day("2026-12-01", "1000", "900", 30)]);
    const why = explainGap(t, "25")!;
    expect(why).toEqual({ covers: "-250.00", average: "150.00" });
    expect(new D(why.covers).plus(why.average).toFixed(2)).toBe(t.gap);
    expect(explainGap({ ...t, covers: null }, "25")).toBeNull();
    expect(coversFor("1001", "10")).toBe(101);
  });
  it("les phrases viennent des chiffres", () => {
    const days = [day("2026-12-07", "1000", "1010"), day("2026-12-08", "1000", "500"), day("2026-12-09", "1000", null)];
    const list = weekInsights(days, totalsOf(days.slice(0, 2)), "2026-12", "2026-12-08");
    expect(list.map((x) => x.title)).toEqual(["Mardi 8 a pesé.", "Un jour sans vente.", "Le mois est en retard."]);
    const weeks = [
      { from: "2026-12-01", to: "2026-12-06", totals: totalsOf([day("2026-12-01", "1000", "1100")]) },
      { from: "2026-12-07", to: "2026-12-13", totals: totalsOf([day("2026-12-07", "1000", "800")]) },
    ];
    const totals = totalsOf([day("2026-12-01", "1000", "1100"), day("2026-12-07", "1000", "800")]);
    const m = monthInsights({ totals, average: "95", goalAverage: "100", goalCovers: 20, weeks });
    expect(m.map((x) => x.title)).toEqual([
      expect.stringMatching(/^Le couvert moyen : −100/),
      expect.stringMatching(/^Les couverts : 0/),
      "La semaine la plus dure : du 7 au 13.",
    ]);
    expect(m[2]!.text).toContain("Sans elle, l'objectif était atteint.");
  });
  it("un seul jour en fin de mois n'est jamais « la semaine la plus dure » (C19-380)", () => {
    const semaine = (from: string, to: string, sales: string) => ({
      from,
      to,
      totals: totalsOf([day(from, "1000", sales)]),
    });
    const weeks = [
      semaine("2026-11-01", "2026-11-01", "5000"),
      semaine("2026-11-02", "2026-11-08", "1100"),
      semaine("2026-11-09", "2026-11-15", "950"),
      semaine("2026-11-30", "2026-11-30", "100"),
    ];
    expect(rankedWeeks(weeks).map((w) => w.from)).toEqual(["2026-11-02", "2026-11-09"]);
    const totals = totalsOf([day("2026-11-02", "1000", "1100")]);
    const m = monthInsights({ totals, average: null, goalAverage: null, goalCovers: null, weeks });
    expect(m.map((x) => x.title)).toEqual(["La semaine la plus dure : du 9 au 15."]);
  });
  it("masse salariale : le dépassement se dit en points", () => {
    expect(payrollGap("34.96", "35")).toEqual({ text: "Tenue", good: true });
    expect(payrollGap("37.2", "35")).toEqual({ text: "+2,2 points", good: false });
    expect(payrollGap(null, "35")).toBeNull();
  });
});

describe("Priorités du mois suivant (C05-100)", () => {
  const titles = (average: string | null) =>
    priorities(
      {
        month: "2026-11",
        average,
        weeks: [],
        totals: { sales: null },
        partial: false,
        nextGrowth: null,
      } as unknown as MonthReview,
      {
        month: "2026-12",
        goal: { ttc: "131000", covers: 4300, average: "30.47" },
        monthHours: null,
      } as unknown as ObjectiveMonth,
    ).map((x) => x.title)[1];
  it("ne demande jamais de viser moins que le mois fini", () => {
    expect(titles("37.38")).toMatch(/^Garder un couvert moyen de 37,38/);
    expect(titles("28.10")).toMatch(/^Viser 30,47/);
    expect(titles(null)).toMatch(/^Viser 30,47/);
  });
});

describe("Saisie et créneaux", () => {
  it("montants tapés à la française", () => {
    expect(amountInput("132 000")).toBe("132000");
    expect(amountInput("132\u202f000,50 €")).toBe("132000.50");
    for (const x of ["", "0", "-5", "abc", "1,234"]) expect(amountInput(x)).toBeNull();
  });
  it("après minuit, la vente compte pour le soir", () => {
    expect([1, 8, 12, 16, 20].map(slotOf)).toEqual([3, 0, 1, 2, 3]);
    expect(heatLevel(0, 100)).toBe(0);
    expect(heatLevel(100, 100)).toBe(4);
  });
});

describe("parts arrondies une seule fois (C05-108)", () => {
  it("55 620 sur 131 000 fait 42 %, pas 43 %", () => {
    expect(percent(shareOf("55620", "131000"), 0)).toBe("42\u00a0%");
    expect(percent(shareOf("55620", "131000"))).toBe("42,5\u00a0%");
    expect(shareOf("1", "0")).toBeNull();
  });
});

describe("notes d'une semaine du plan (C05-124)", () => {
  const text = (days: [string, ...string[]][]) =>
    notesText(datedNotes(days.map(([date, ...labels]) => ({ date, labels }))));

  it("deux jours fermés de suite sont écrits tous les deux", () => {
    expect(text([["2026-12-29"], ["2026-12-30", "Fermé"], ["2026-12-31", "Fermé", "Réveillon"]])).toBe(
      "Mer. 30 au jeu. 31 : Fermé · Jeu. 31 : Réveillon",
    );
    // Deux fermetures séparées par un jour ouvert restent deux notes.
    expect(text([["2026-12-28", "Fermé"], ["2026-12-29"], ["2026-12-30", "Fermé"]])).toBe(
      "Lun. 28 : Fermé · Mer. 30 : Fermé",
    );
  });

  it("une fermeture ne disparaît pas derrière trois autres notes", () => {
    expect(
      text([
        ["2026-12-28", "Match"],
        ["2026-12-29", "Salon"],
        ["2026-12-30", "Concert"],
        ["2026-12-31", "Fermé"],
      ]),
    ).toBe("Lun. 28 : Match · Mar. 29 : Salon · Jeu. 31 : Fermé");
    expect(text([["2026-12-28"]])).toBe("Rien de particulier");
  });
  it("une semaine passée sans vente reçue n'est jamais « à venir » (C05-131)", () => {
    const w = { from: "2026-12-07", to: "2026-12-13" };
    expect(weekState(w, null, "2026-12-26")).toBe("sans_ventes");
    expect(weekState(w, "2026-12-05", "2026-12-26")).toBe("sans_ventes");
    expect(weekState(w, null, "2026-12-13")).toBe("en_cours");
    expect(weekState(w, "2026-12-06", "2026-12-07")).toBe("en_cours");
    expect(weekState(w, "2026-12-10", "2026-12-26")).toBe("en_cours");
    expect(weekState(w, "2026-12-13", "2026-12-14")).toBe("finie");
    expect(weekState(w, null, "2026-12-06")).toBe("a_venir");
  });
});
