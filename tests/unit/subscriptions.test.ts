import { describe, expect, it } from "vitest";
import {
  detectSubscriptions,
  subscriptionDueSoon,
  subscriptionTotals,
  type DeclaredCharge,
  type Payment,
} from "@/lib/finance/subscriptions";

const TODAY = "2026-12-01";
const pay = (key: string, date: string, ht: string, est = "e1"): Payment => ({
  key,
  label: key,
  date,
  ht,
  ttc: (Number(ht) * 1.2).toFixed(2),
  source: "facture",
  establishmentId: est,
});

const charge = (over: Partial<DeclaredCharge>): DeclaredCharge => ({
  id: "c",
  label: "Charge",
  category: "telecom_software",
  recurrence: "monthly",
  amountHt: "100.00",
  amountTtc: "120.00",
  start: "2026-01-01",
  until: null,
  establishmentId: "e1",
  ...over,
});

describe("FIN-SUBS-001 : détection", () => {
  it("coût annuel exact : 100 € par an restent 100 €, sans passer par le mensuel arrondi", () => {
    const list = detectSubscriptions(
      [pay("Nom de domaine", "2025-02-01", "100.00"), pay("Nom de domaine", "2026-02-01", "100.00")],
      [],
      TODAY,
    );
    expect(list[0]).toMatchObject({ monthlyHt: "8.33", yearlyHt: "100.00" });
  });

  it("charge saisie le 31 : l'échéance reste en fin de mois, sans dérive après février", () => {
    const [x] = detectSubscriptions([], [charge({ start: "2026-01-31" })], "2026-05-15");
    expect(x).toMatchObject({ lastDate: "2026-04-30", nextDate: "2026-05-31", endsOn: null });
  });

  it("charge saisie qui se termine : aucune échéance annoncée après la date de fin", () => {
    const [x] = detectSubscriptions([], [charge({ until: "2026-12-15" })], TODAY);
    expect(x).toMatchObject({ status: "actif", nextDate: null, endsOn: "2026-12-15" });
    expect(subscriptionDueSoon(x!, TODAY)).toBe(false);
  });

  it("deux établissements payés à des jours différents : un abonnement chacun au lieu d'aucun", () => {
    const days = ["2026-09", "2026-10", "2026-11"];
    const list = detectSubscriptions(
      days.flatMap((m) => [pay("Musique", `${m}-01`, "30.00", "e1"), pay("Musique", `${m}-15`, "40.00", "e2")]),
      [],
      TODAY,
    );
    expect(list.map((x) => [x.establishmentIds, x.monthlyHt])).toEqual([
      [["e2"], "40.00"],
      [["e1"], "30.00"],
    ]);
  });

  it("charge saisie et factures du même fournisseur : comptées une fois, la catégorie saisie est gardée", () => {
    const paid = ["2026-09-05", "2026-10-05", "2026-11-05"].map((d) => pay("Opérateur", d, "100.00"));
    const same = detectSubscriptions(paid, [charge({ supplier: "OPERATEUR" })], TODAY);
    expect(same.map((x) => [x.origin, x.category])).toEqual([["facture", "telecom_software"]]);
    // Autre montant, autre établissement ou fournisseur non saisi : ce sont deux charges.
    for (const over of [
      { supplier: "Opérateur", amountHt: "300.00" },
      { supplier: "Opérateur", establishmentId: "e2" },
      {},
    ])
      expect(detectSubscriptions(paid, [charge(over)], TODAY)).toHaveLength(2);
  });

  it("mensuel stable : repéré, coût mensuel et annuel, prochaine échéance, hausse signalée", () => {
    const list = detectSubscriptions(
      [
        pay("Logiciel caisse", "2026-08-05", "59.00"),
        pay("Logiciel caisse", "2026-09-05", "59.00"),
        pay("Logiciel caisse", "2026-10-05", "59.00"),
        pay("Logiciel caisse", "2026-11-05", "64.90"),
      ],
      [],
      TODAY,
    );
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      frequency: "monthly",
      occurrences: 4,
      lastHt: "64.90",
      previousHt: "59.00",
      monthlyHt: "64.90",
      yearlyHt: "778.80",
      nextDate: "2026-12-05",
      status: "actif",
      increasePct: "10.0",
    });
    expect(subscriptionDueSoon(list[0]!, TODAY)).toBe(true);
  });

  it("prix changé une fois, même de plus de 20 % : l'abonnement reste, avec sa hausse (C19-514)", () => {
    const mois = (...prix: string[]) =>
      detectSubscriptions(
        prix.map((ht, i) => pay("Caisse", `2026-${String(12 - prix.length + i).padStart(2, "0")}-05`, ht)),
        [],
        TODAY,
      );
    expect(mois("100.00", "100.00", "100.00", "130.00")[0]).toMatchObject({
      lastHt: "130.00",
      yearlyHt: "1560.00",
      increasePct: "30.0",
    });
    expect(mois("100.00", "100.00", "100.00", "130.00", "130.00")[0]).toMatchObject({ lastHt: "130.00" });
    expect(mois("100.00", "100.00", "100.00", "60.00")[0]).toMatchObject({ lastHt: "60.00", increasePct: null });
    // Trop peu de recul, montant plus que doublé, ou prix qui change deux fois : toujours pas un abonnement.
    expect(mois("100.00", "100.00", "130.00")).toEqual([]);
    expect(mois("100.00", "100.00", "100.00", "250.00")).toEqual([]);
    expect(mois("100.00", "100.00", "100.00", "180.00", "100.00")).toEqual([]);
  });
  it("montants irréguliers (fournisseur alimentaire), écarts hebdomadaires ou seulement 2 paiements mensuels : pas un abonnement", () => {
    const meat = ["2026-08-03", "2026-09-02", "2026-10-03", "2026-11-02"].map((d, i) =>
      pay("Boucherie", d, ["420.00", "980.00", "310.00", "655.00"][i]!),
    );
    const weekly = ["2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23"].map((d) => pay("Pain", d, "40.00"));
    const two = [pay("Nouveau", "2026-10-10", "20.00"), pay("Nouveau", "2026-11-10", "20.00")];
    expect(detectSubscriptions([...meat, ...weekly, ...two], [], TODAY)).toEqual([]);
  });

  it("annuel avec 2 paiements ; trimestriel ; plus de paiement depuis l'échéance + 15 jours : à vérifier", () => {
    const list = detectSubscriptions(
      [
        pay("Assurance", "2025-01-15", "1200.00"),
        pay("Assurance", "2026-01-14", "1260.00"),
        pay("Extincteurs", "2026-02-01", "90.00"),
        pay("Extincteurs", "2026-05-01", "90.00"),
        pay("Extincteurs", "2026-08-01", "90.00"),
        pay("Musique", "2026-05-20", "30.00"),
        pay("Musique", "2026-06-20", "30.00"),
        pay("Musique", "2026-07-20", "30.00"),
      ],
      [],
      TODAY,
    );
    const by = (k: string) => list.find((x) => x.key === k)!;
    expect(by("Assurance")).toMatchObject({
      frequency: "yearly",
      monthlyHt: "105.00",
      yearlyHt: "1260.00",
      nextDate: "2027-01-14",
      status: "actif",
    });
    expect(by("Extincteurs")).toMatchObject({
      frequency: "quarterly",
      monthlyHt: "30.00",
      nextDate: "2026-11-01",
      status: "a_verifier",
    }); // 30 jours après l'échéance
    expect(by("Musique")).toMatchObject({ status: "a_verifier", nextDate: "2026-08-20" });
    expect(subscriptionTotals(list)).toMatchObject({
      count: 1,
      toCheck: 2,
      monthlyHt: "105.00",
      yearlyHt: "1260.00",
      increases: 1,
    });
  });

  it("charges récurrentes saisies : reprises avec leur prochaine échéance ; terminées : ignorées", () => {
    const list = detectSubscriptions(
      [],
      [
        {
          id: "a",
          label: "Loyer",
          category: "rent",
          recurrence: "monthly",
          amountHt: "2500.00",
          amountTtc: "3000.00",
          start: "2025-03-01",
          until: null,
          establishmentId: "e1",
        },
        {
          id: "b",
          label: "Ancien leasing",
          category: "other",
          recurrence: "monthly",
          amountHt: "100.00",
          amountTtc: "120.00",
          start: "2024-01-01",
          until: "2026-06-30",
          establishmentId: "e1",
        },
      ],
      TODAY,
    );
    expect(list.map((x) => [x.label, x.origin, x.lastDate, x.nextDate, x.yearlyHt, x.status])).toEqual([
      ["Loyer", "declare", "2026-12-01", "2027-01-01", "30000.00", "actif"],
    ]);
    expect(subscriptionTotals(list)).toMatchObject({ count: 1, monthlyHt: "2500.00", yearlyHt: "30000.00" });
  });
});
