import { describe, expect, it } from "vitest";
import { habitualOutflows, readUntil, upcomingPurchases, type PastTx } from "@/lib/bank/habitual";
import { periodToDate } from "@/lib/web/payroll-period";

const NONE = new Set<string>();
const tx = (date: string, amount: string, category: string | null, invoiced = false): PastTx => ({
  date,
  amount,
  category,
  invoiced,
});
/** Un petit flux ancien : l'historique est lu depuis cette date. */
const since = (date: string) => tx(date, "10.00", "ventes_cb");

describe("sorties habituelles prolongées (C19-001)", () => {
  it("loyer mensuel révisé : le dernier montant payé, même jour, un par mois de l'horizon (C19-515)", () => {
    const f = habitualOutflows(
      [since("2026-09-01"), tx("2026-10-05", "-2000.00", "loyer"), tx("2026-11-05", "-2100.00", "loyer")],
      "2026-12-01",
      "2027-01-31",
      NONE,
    );
    expect(f.map((x) => [x.date, x.amount])).toEqual([
      ["2026-12-05", "-2100.00"],
      ["2027-01-05", "-2100.00"],
    ]);
  });

  it("loyer avec une régularisation de plus de 15 %, ou salaires : la moyenne des deux derniers mois reste", () => {
    const deux = (category: string, avant: string, apres: string) =>
      habitualOutflows(
        [since("2026-09-01"), tx("2026-10-15", avant, category), tx("2026-11-15", apres, category)],
        "2026-12-10",
        "2026-12-31",
        NONE,
      ).map((x) => x.amount);
    expect(deux("loyer", "-2000.00", "-2600.00")).toEqual(["-2300.00"]);
    expect(deux("salaires", "-2000.00", "-2100.00")).toEqual(["-2050.00"]);
  });

  it("mois en cours déjà payé : non recompté ; payé en partie : seul le reste compte ; en retard : aujourd'hui", () => {
    const base = [
      since("2026-09-01"),
      tx("2026-10-05", "-1000.00", "loyer"),
      tx("2026-11-05", "-1000.00", "loyer"),
      tx("2026-10-15", "-400.00", "charges_sociales"),
      tx("2026-11-15", "-400.00", "charges_sociales"),
      tx("2026-10-10", "-90.00", "energie"),
      tx("2026-11-10", "-90.00", "energie"),
    ];
    const f = habitualOutflows(
      [...base, tx("2026-12-05", "-1000.00", "loyer"), tx("2026-12-15", "-100.00", "charges_sociales")],
      "2026-12-20",
      "2026-12-31",
      NONE,
    );
    expect(f.map((x) => [x.category, x.date, x.amount])).toEqual([
      ["charges_sociales", "2026-12-20", "-300.00"],
      ["energie", "2026-12-20", "-90.00"],
    ]);
  });

  it("salaires payés fin de mois ou au début du suivant : rattachés au bon mois, plusieurs virements additionnés", () => {
    const f = habitualOutflows(
      [
        since("2026-09-01"),
        tx("2026-10-31", "-3000.00", "salaires"),
        tx("2026-10-31", "-1000.00", "salaires"),
        tx("2026-12-02", "-4000.00", "salaires"),
      ],
      "2026-12-20",
      "2027-02-10",
      NONE,
    );
    expect(f.map((x) => [x.date, x.amount])).toEqual([
      ["2027-01-02", "-4000.00"],
      ["2027-02-02", "-4000.00"],
    ]);
  });

  it("un paiement le 31 tombe le dernier jour d'un mois plus court", () => {
    const f = habitualOutflows(
      [since("2026-11-01"), tx("2026-12-31", "-500.00", "emprunt"), tx("2027-01-31", "-500.00", "emprunt")],
      "2027-02-10",
      "2027-03-31",
      NONE,
    );
    expect(f.map((x) => x.date)).toEqual(["2027-02-28", "2027-03-31"]);
  });

  it("loyer trimestriel : reconnu à trois mois d'écart, jamais mensualisé", () => {
    const f = habitualOutflows(
      [since("2026-06-01"), tx("2026-07-01", "-9000.00", "loyer"), tx("2026-10-01", "-9300.00", "loyer")],
      "2026-12-20",
      "2027-01-31",
      NONE,
    );
    expect(f).toMatchObject([{ date: "2027-01-01", amount: "-9300.00" }]);
  });

  it("jamais deviné : une seule fois, historique trop court, déjà prévu, déjà facturé ou entrée d'argent", () => {
    const at = (txs: PastTx[], skip = NONE) => habitualOutflows(txs, "2026-12-01", "2026-12-31", skip);
    const rent = [tx("2026-10-05", "-2000.00", "loyer"), tx("2026-11-05", "-2000.00", "loyer")];
    expect(at([])).toEqual([]);
    expect(at([since("2026-09-01"), tx("2026-11-05", "-2000.00", "loyer")])).toEqual([]);
    expect(at([since("2026-10-10"), ...rent.slice(1)])).toEqual([]);
    expect(at([since("2026-09-01"), ...rent], new Set(["loyer"]))).toEqual([]);
    expect(at([since("2026-09-01"), ...rent.map((t) => ({ ...t, invoiced: true }))])).toEqual([]);
    expect(at([since("2026-09-01"), ...rent.map((t) => ({ ...t, amount: "2000.00" }))])).toEqual([]);
    expect(at([since("2026-09-01"), ...rent.map((t) => ({ ...t, category: "impots_tva" }))])).toEqual([]);
  });
});

describe("achats fournisseurs à venir", () => {
  // 8 semaines entières à 700 € : 100 € par jour.
  const purchases = Array.from({ length: 8 }, (_, k) =>
    tx(new Date(Date.UTC(2026, 10, 30 - 7 * (k + 1))).toISOString().slice(0, 10), "-700.00", "fournisseurs"),
  );
  // La banque est lue jusqu'à la veille.
  const past = [tx("2026-11-29", "10.00", "ventes_cb"), ...purchases];

  it("rythme moyen × durée, semaine entamée au prorata", () => {
    const r = upcomingPurchases(past, [], "2026-11-30", "2026-12-09")!;
    expect(r).toMatchObject({ weekly: "700.00", weeks: 8 });
    expect(r.flows.map((f) => [f.date, f.amount])).toEqual([
      ["2026-12-03", "-700.00"],
      ["2026-12-09", "-300.00"],
    ]);
  });

  it("factures déjà connues déduites : le total ne compte jamais deux fois le même achat", () => {
    const r = upcomingPurchases(past, [{ date: "2026-12-02", amount: "900.00" }], "2026-11-30", "2026-12-13")!;
    expect(r.flows.map((f) => [f.date, f.amount])).toEqual([["2026-12-10", "-500.00"]]);
  });

  it("moins de 4 semaines lues ou aucun achat : pas d'estimation", () => {
    expect(upcomingPurchases(past.slice(0, 4), [], "2026-11-30", "2026-12-09")).toBeNull();
    expect(upcomingPurchases([], [], "2026-11-30", "2026-12-09")).toBeNull();
    expect(upcomingPurchases([since("2026-10-01")], [], "2026-11-30", "2026-12-09")).toBeNull();
  });
});

describe("relevé en retard (C19-120)", () => {
  it("jusqu'où la lecture va : à jour, en retard, très en retard", () => {
    expect(readUntil(["2026-11-26"], "2026-11-30")).toBe("2026-11-30");
    expect(readUntil(["2026-11-25", "2026-11-20"], "2026-12-05")).toBe("2026-11-26");
    expect(readUntil(["2026-10-01"], "2026-12-05")).toBe("2026-12-05");
    expect(readUntil(["2026-11-20", "2026-12-05"], "2026-12-05")).toBe("2026-12-05");
    expect(readUntil([], "2026-12-05")).toBe("2026-12-05");
  });

  it("achats : les jours pas encore lus ne baissent pas le rythme", () => {
    const past = Array.from({ length: 10 }, (_, k) =>
      tx(new Date(Date.UTC(2026, 10, 15 - 7 * k)).toISOString().slice(0, 10), "-700.00", "fournisseurs"),
    );
    // Lu jusqu'au 15 novembre, regardé le 6 décembre : toujours 700 € par semaine (437,50 € avant).
    expect(upcomingPurchases(past, [], "2026-12-06", "2026-12-12")).toMatchObject({ weekly: "700.00" });
  });

  const wages = (...rows: [string, string][]) => [
    since("2026-08-01"),
    ...rows.map(([d, a]) => tx(d, a, "salaires")),
    tx("2026-12-04", "10.00", "ventes_cb"),
  ];
  it("salaires de novembre pas encore lus : ils ne disparaissent plus, et restent dus aujourd'hui", () => {
    const f = habitualOutflows(
      wages(["2026-10-05", "-4000.00"], ["2026-11-05", "-4000.00"]),
      "2026-12-08",
      "2027-01-31",
      NONE,
    );
    expect(f.map((x) => [x.date, x.amount])).toEqual([
      ["2026-12-08", "-4000.00"],
      ["2027-01-05", "-4000.00"],
    ]);
  });

  it("acompte de novembre lu, solde pas encore : la moyenne reste entière et seul le solde est dû", () => {
    const f = habitualOutflows(
      wages(
        ["2026-09-15", "-1000.00"],
        ["2026-10-05", "-3000.00"],
        ["2026-10-15", "-1000.00"],
        ["2026-11-05", "-3000.00"],
        ["2026-11-15", "-1000.00"],
      ),
      "2026-12-08",
      "2027-01-10",
      NONE,
    );
    expect(f.map((x) => [x.date, x.amount])).toEqual([
      ["2026-12-08", "-3000.00"],
      ["2026-12-15", "-1000.00"],
      ["2027-01-05", "-3000.00"],
    ]);
  });

  it("relevé lu au-delà du mois : une sortie arrêtée reste arrêtée", () => {
    const rows = [...wages(["2026-10-05", "-4000.00"], ["2026-11-05", "-4000.00"]), tx("2026-12-09", "5.00", null)];
    expect(habitualOutflows(rows, "2026-12-10", "2027-01-31", NONE)).toEqual([]);
  });
});

describe("période arrêtée à aujourd'hui (C19-005)", () => {
  it("mois en cours coupé, mois passé entier, mois futur nul", () => {
    expect(periodToDate({ from: "2026-12-01", to: "2026-12-31" }, "2026-12-23")).toEqual({
      from: "2026-12-01",
      to: "2026-12-23",
    });
    expect(periodToDate({ from: "2026-11-01", to: "2026-11-30" }, "2026-12-23")!.to).toBe("2026-11-30");
    expect(periodToDate({ from: "2027-01-01", to: "2027-01-31" }, "2026-12-23")).toBeNull();
  });
});
