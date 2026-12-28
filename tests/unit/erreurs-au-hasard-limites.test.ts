import { describe, expect, it } from "vitest";
import {
  alignOnWhole,
  comparisonPeriod,
  isProfitCompareMode,
  isProfitGranularity,
  profitDelta,
  sumProfitLines,
  type ProfitLine,
} from "@/lib/finance/profit";
import { targetsFromBase } from "@/lib/finance/budget-growth";
import { objectivesFromTarget } from "@/lib/finance/planning-objectives";
import { turnover } from "@/lib/finance/theoretical-stock";
import { type Figure } from "@/lib/finance";
import { afterTaxCard } from "@/app/(app)/finance/mon-argent/mon-argent-commun";
import { plannedFlows } from "@/lib/bank/planned";
import { analyseCooling, nextCheckAt, type CurvePoint } from "@/lib/haccp/cooling";
import { addOpenDay } from "@/lib/haccp/opening";
import { regrouperRappels } from "@/lib/haccp/rappels-bandeau";
import { readRoundDraft, roundDraftFromForm } from "@/lib/haccp/round-draft";
import { guessVat } from "@/lib/purchasing/import-vat";
import { importedStock } from "@/lib/purchasing/imported-stock";
import { inventoryExport } from "@/lib/purchasing/inventory-export";
import { packCountFromName } from "@/lib/purchasing/pack-count";
import { compareZones, NO_ZONE } from "@/lib/stock/storage-zones";
import { reviewsDue } from "@/lib/team/development";
import { latin1Bytes } from "@/lib/team/dpae-xml";
import { declaredHire } from "@/lib/team/embauches";
import { missedClockDue } from "@/lib/team/emargement";
import { computeRc } from "@/lib/team/leave";
import { rhReminderText } from "@/lib/team/rh-deadlines";
import { workPermitsSchema } from "@/lib/team/work-permits-schema";

/** Endroits où une erreur glissée au hasard passait inaperçue, relus un par un. Données fictives (tour 166). */

const chiffre = (value: string | null, over: Partial<Figure> = {}): Figure => ({
  key: "x",
  label: "x",
  value,
  unit: "EUR",
  formula: "x",
  sources: [],
  status: "real_unvalidated",
  reliability: "high",
  period: { from: "2026-11-01", to: "2026-11-30" },
  lastSyncAt: null,
  computedAt: "2026-11-30T00:00:00Z",
  validation: "not_applicable",
  evidence: [],
  warnings: [],
  isDemo: false,
  ...over,
});
/** Une société : ventes, bénéfice avant impôt, impôt, bénéfice après impôt. */
const societe = (ventes: string | null, avant: string | null, impot: string | null, apres: string | null) =>
  ({
    revenueHt: chiffre(ventes),
    costOfGoods: chiffre(null),
    payroll: chiffre(null),
    otherCharges: chiffre(null),
    profitBeforeTax: chiffre(avant),
    tax: chiffre(impot),
    profitAfterTax: chiffre(apres),
    netMargin: chiffre(null, { reliability: "none" }),
  }) satisfies ProfitLine;

describe("bénéfice de plusieurs sociétés (C12-329)", () => {
  const soumise = societe("1000.00", "200.00", "30.00", "170.00");
  const nonSoumise = societe("3000.00", "600.00", null, null);
  it("impôt d'une société inconnu : pas de bénéfice après impôt pour l'ensemble, ni de marge", () => {
    const somme = sumProfitLines([soumise, nonSoumise]);
    const bloc = societe("4000.00", "800.01", "120.00", "680.01");
    for (const l of [somme, alignOnWhole(somme, bloc)]) {
      expect(l.profitAfterTax).toMatchObject({ value: null, status: "missing", reliability: "none" });
      expect(l.netMargin).toMatchObject({ value: null, status: "missing", reliability: "none" });
      expect(l.profitAfterTax.warnings[0]).toMatch(/^1 société sans impôt estimé/);
      expect(l.tax.value).toBe("30.00");
    }
    // Le bénéfice avant impôt reste celui de l'ensemble.
    expect(alignOnWhole(somme, bloc).profitBeforeTax.value).toBe("800.01");
  });
  it("une société sans aucune donnée n'empêche rien ; la fiabilité est celle de l'ensemble", () => {
    const s = sumProfitLines([societe(null, null, null, null), soumise]);
    expect([s.profitAfterTax.value, s.netMargin.value]).toEqual(["170.00", "17.00"]);
    expect(s.netMargin.reliability).toBe("low");
    expect(s.profitAfterTax.warnings).toEqual(["1 société sans donnée pour ce montant."]);
    const deux = sumProfitLines([soumise, soumise]);
    expect(deux.netMargin.reliability).toBe("high");
    expect(deux.profitAfterTax).toMatchObject({ value: "340.00", warnings: [] });
  });
  it("Mon argent : la carte « Bénéfice après impôt » dit aussi « Donnée manquante »", () => {
    const cartes = {
      cards: [
        { key: "profit", amount: chiffre("800.00") },
        { key: "revenue", amount: chiffre("4000.00") },
      ],
    } as unknown as Parameters<typeof afterTaxCard>[0];
    const partielle = afterTaxCard(cartes, sumProfitLines([soumise, nonSoumise]), null);
    expect([partielle?.cur.value, partielle?.cur.status, partielle?.share]).toEqual([null, "missing", null]);
    const entiere = afterTaxCard(cartes, sumProfitLines([soumise, soumise]), null);
    expect([entiere?.cur.value, entiere?.share?.value]).toEqual(["740.00", "18.5"]);
  });
  it("aucune société, une seule, impôts tous inconnus", () => {
    expect(() => sumProfitLines([])).toThrow("Aucune ligne");
    expect(sumProfitLines([soumise])).toBe(soumise);
    expect(sumProfitLines([nonSoumise, nonSoumise]).profitAfterTax.warnings).toEqual([]);
  });
});

describe("finance", () => {
  it("choix de l'adresse, comparaison d'une semaine entière, écart au dixième", () => {
    expect(["day", "x"].map(isProfitGranularity)).toEqual([true, false]);
    expect(["none", "x"].map(isProfitCompareMode)).toEqual([true, false]);
    // Sept jours : la semaine juste avant ; deux jours : les mêmes jours de la semaine d'avant.
    expect(comparisonPeriod({ from: "2026-11-09", to: "2026-11-15" }, "previous")).toEqual({
      from: "2026-11-02",
      to: "2026-11-08",
    });
    expect(comparisonPeriod({ from: "2026-11-14", to: "2026-11-15" }, "previous")).toEqual({
      from: "2026-11-07",
      to: "2026-11-08",
    });
    // 100 pour 300 : 33,333 % se dit 33,3 %.
    expect(profitDelta(chiffre("400"), chiffre("300"))).toEqual({ amount: "100.00", pct: "33.3" });
  });
  it("budget, objectifs, rotation : arrondis au centime", () => {
    // 1 000 € sur 30 jours, 31 jours visés : 1 033,333 €.
    const base = {
      days: 30,
      revenueHt: "1000",
      covers: null,
      chargesHt: null,
      food: null,
      beverage: null,
      payroll: null,
    } as Parameters<typeof targetsFromBase>[0];
    expect(targetsFromBase(base, 31, "0").revenueHt).toBe("1033.33");
    // 1 000 € visés, 30 % : 300 € à 13 € de l'heure, 23 h, soit 43,478 € de ventes par heure.
    expect(objectivesFromTarget("1000", "30", "13")).toEqual({ cost: "300.00", hours: "23", productivity: "43.48" });
    // Un jour entre deux inventaires se calcule, zéro non.
    expect(turnover("10", "10", "10", 1).rotation?.toFixed()).toBe("1");
    expect(turnover("1", "1", "1", 1).daysOfStock?.toFixed()).toBe("1");
    expect(turnover("10", "10", "10", 0).rotation).toBeNull();
  });
  it("sortie prévue le lendemain de la dernière opération lue : comptée dès aujourd'hui", () => {
    const loyer = {
      label: "Loyer",
      category: null,
      amount: "-900.00",
      startDate: "2026-11-11",
      endDate: null,
      recurrence: "once",
    };
    const carte = { date: "2026-11-10", amount: "-12.00", label: "Carte", category: null, invoiced: false };
    const r = plannedFlows([loyer], [carte], "2026-11-12", "2026-11-30");
    expect(r.unreadFrom).toBe("2026-11-11");
    expect(r.flows.map((f) => [f.date, f.late])).toEqual([["2026-11-12", "2026-11-11"]]);
  });
});

describe("HACCP", () => {
  const h = (hhmm: string) => new Date(`2026-11-10T${hhmm}:00Z`);
  const courbe = (fin: string): CurvePoint[] => [
    { at: h("12:00"), temp: "70", kind: "debut" },
    { at: h("13:30"), temp: fin, kind: "fin" },
  ];
  it("10 °C pile n'est pas « sous 10 °C » : refroidissement non conforme", () => {
    const pile = analyseCooling(courbe("10"), { targetTemp: "10", maxMinutes: 120, finished: true });
    expect([pile.conform, pile.dangerExitAt]).toEqual([false, null]);
    expect(pile.problems).toEqual(["pas descendu sous 10 °C", "jamais mesuré sous 10 °C"]);
    expect(analyseCooling(courbe("9.9"), { targetTemp: "10", maxMinutes: 120, finished: true }).conform).toBe(true);
    // Le rappel de mesure continue tant que la température n'est pas sous la cible.
    expect(nextCheckAt(courbe("10"), 30, "10")).toEqual(h("14:00"));
    expect(nextCheckAt(courbe("9.9"), 30, "10")).toBeNull();
  });
  it("jours rouverts : les 400 plus récents", () => {
    const jours = Array.from({ length: 400 }, (_, i) => new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10));
    const r = addOpenDay(jours, "2026-12-01");
    expect([r.length, r[0], r.at(-1)]).toEqual([400, "2025-01-02", "2026-12-01"]);
  });
  it("même produit rappelé deux fois au même degré : la première fiche, la date la plus récente", () => {
    const a = { id: 1, label: "Brie", strength: "certain", publishedAt: new Date("2026-11-01") };
    const b = { id: 2, label: "brie", strength: "certain", publishedAt: new Date("2026-11-05") };
    expect(regrouperRappels([a, b])).toEqual([{ ...a, publishedAt: b.publishedAt, rappels: 2 }]);
  });
  it("brouillon de relevés abîmé : ignoré", () => {
    const f = new FormData();
    f.append("equipmentId", "e1");
    f.append("t:e1", "3");
    const bon = JSON.parse(roundDraftFromForm(f, 1000)!) as Record<string, unknown>;
    const lire = (x: object) => readRoundDraft(JSON.stringify(x), 2000, ["e1"]);
    expect(lire(bon)?.at).toBe(1000);
    expect(lire({ ...bon, v: -1 })).toBeNull();
    expect(lire({ ...bon, at: "1000" })).toBeNull();
    expect(lire({ ...bon, d: null })).toBeNull();
  });
});

describe("achats et stock", () => {
  it("vinaigres : au taux des aliments", () => {
    expect(guessVat({ name: "Xérès 75 cl", family: "Vinaigres" })).toBe(
      guessVat({ name: "Farine", family: "Épicerie" }),
    );
  });
  it("quantité importée à quatre décimales, sans zone à la fin, un paquet de un n'est pas un colis", () => {
    expect(importedStock({ name: "Safran", unit: "kg", packSize: null }, "0.12345678", "kg").quantity).toBe("0.1235");
    expect([NO_ZONE, "Zinc", "Bar"].sort(compareZones)).toEqual(["Bar", "Zinc", NO_ZONE]);
    expect(packCountFromName("Eau 1x33cl")).toBeNull();
    expect(packCountFromName("Eau 33cl")).toBeNull();
  });
  it("inventaire exporté : nom de la catégorie, total d'un groupe sans aucun prix", () => {
    const ligne = (name: string, category: string, value: string | null) => ({
      name,
      unit: "kg",
      category,
      zone: null,
      quantity: "1",
      unitCost: value,
      value,
    });
    const r = inventoryExport({ countDate: "2026-11-30", label: null, validatedAt: null }, "Test", [
      ligne("Farine", "food", "2.00"),
      ligne("Vin", "beverage", null),
    ]);
    expect(r.rows.map((x) => [x[0], x[1], x.at(-1)])).toEqual([
      ["Vin", "Achats boissons", "Donnée manquante"],
      ["Farine", "Achats alimentaires", "2"],
      ["Total liquide", "", "Donnée manquante"],
      ["Total solide alimentaire", "", "2"],
      ["Total de l'inventaire HT", "", "2"],
    ]);
  });
});

describe("équipe", () => {
  it("entretien fait le jour même de l'embauche : il compte", () => {
    const fait = (doneOn: string) => [{ id: "1", kind: "professionnel", status: "realise", doneOn, scheduledOn: null }];
    const due = (doneOn: string) => reviewsDue("2026-01-05", fait(doneOn), "2026-11-01")[0]?.dueOn;
    // Douze mois après l'embauche, ou quatre ans après l'entretien.
    expect([due("2026-01-04"), due("2026-01-05")]).toEqual(["2027-01-05", "2030-01-05"]);
  });
  it("avenant : l'embauche à déclarer est celle du contrat qu'il modifie, pas celle d'un autre", () => {
    const c = (id: string, startDate: string, amendsId: string | null = null) => ({
      id,
      amendsId,
      kind: "cdi",
      position: "Serveur",
      startDate,
      endDate: null,
    });
    const autre = c("autre", "2024-01-01"),
      initial = c("initial", "2025-01-01");
    const seul = { ...initial, position: "Chef" };
    expect(
      declaredHire([autre, seul, c("avenant", "2026-01-01", "initial")], c("avenant", "2026-01-01", "initial")).id,
    ).toBe("initial");
  });
  it("DPAE en ISO-8859-1 : « ÿ » (255) passe, le caractère suivant non", () => {
    expect([...latin1Bytes("ÿ")]).toEqual([255]);
    expect(() => latin1Bytes("Ā")).toThrow("hors ISO-8859-1");
  });
  it("oubli de pointage : service de 5 h, encore la même journée à 5 h 15", () => {
    expect([missedClockDue("05:00", "05:15"), missedClockDue("23:50", "00:05")]).toEqual([true, true]);
    expect([missedClockDue("05:00", "05:14"), missedClockDue("05:00", "07:01")]).toEqual([false, false]);
  });
  it("repos compensateur : la semaine finie le jour de la fin du contrat soldé n'est pas recomptée", () => {
    const contrat = (startDate: string, endDate: string | null) => ({
      kind: "cdi",
      startDate,
      endDate,
      weeklyHours: "35",
    });
    const rc = (fin: string) =>
      computeRc({
        contracts: [contrat("2026-01-05", fin), contrat("2026-10-05", null)],
        weeks: [{ monday: "2026-09-07", workedMin: 40 * 60 }],
        absences: [],
        adjustments: [],
        overtimeAsRest: true,
        today: "2026-11-30",
      } as Parameters<typeof computeRc>[0]).weeks.length;
    // Contrat fini le dimanche 13 septembre, puis une coupure : tout est soldé jusque-là.
    expect(rc("2026-09-13")).toBe(0);
  });
  it("rappels RH : au-delà de six, « et 1 autre », « et 2 autres »", () => {
    const e = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ text: `Ligne ${i}` })) as unknown as Parameters<typeof rhReminderText>[0];
    const fin = (n: number) => rhReminderText(e(n), [], "Test").body.split(" · ").at(-1);
    expect([fin(6), fin(7), fin(8)]).toEqual(["Ligne 5", "et 1 autre", "et 2 autres"]);
  });
  it("autorisations de travail : une carte vide est retirée, une demande en cours seule reste", () => {
    const vide = { type: "", number: "", validFrom: "", expiry: "", authorizationDate: "", pending: false };
    const lire = (x: object) => workPermitsSchema.safeParse([{ ...vide, ...x }]);
    expect(lire({}).data).toEqual([]);
    expect(lire({ pending: true }).data).toHaveLength(1);
    expect(lire({ number: "AB12" }).success).toBe(false);
  });
});
