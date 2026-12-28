import { describe, expect, it } from "vitest";
import { firstBilling, isBankDay } from "@/lib/billing/calendar";
import { SUPPLIER_SCORE_WEIGHTS } from "@/lib/finance/supplier-score";
import { MARK, billingState, missingStart, type BillingFacts } from "@/lib/billing/state";
import { checkIban, sepaXml, type SepaFile } from "@/lib/billing/sepa";
import { D, Money } from "@/lib/finance";
import {
  fasterAdvice,
  minimumAdvice,
  type CartLineForAdvice,
  type SpeedSupplier,
} from "@/lib/purchasing/best-supplier";
import { packInItemUnit } from "@/lib/purchasing/file-unit";
import { francoOf, francoStatus, lineFrancoQuantity } from "@/lib/purchasing/franco";
import {
  forecastConsumption,
  hasRhythm,
  nextPreparation,
  orderForDeliveryLabel,
  orderForDeliveryPairs,
} from "@/lib/purchasing/order-day";
import { foodCostFigures, ratioPct, type FoodCostRow } from "@/lib/stock/food-cost";
import { matchInvoiceLine, priceInStockUnit } from "@/lib/stock/invoice-line-pricing";

/** Tour 154 de l'audit 360° (chantier 12) : achats, ratio matière et prélèvements, juste à la limite de chaque règle. */
describe("commande et franco", () => {
  const ligne = (supplierId: string, amount: string, alternatives: Record<string, string> = {}): CartLineForAdvice => ({
    itemId: `i-${supplierId}`,
    name: "Tomates",
    supplierId,
    amountHt: new D(amount),
    alternatives: Object.entries(alternatives).map(([id, a]) => ({ supplierId: id, amountHt: new D(a) })),
  });
  it("minimum atteint au centime près : le produit peut y être déplacé", () => {
    const conseil = (totalB: string) =>
      minimumAdvice(
        [ligne("a", "10", { b: "11" }), ligne("b", totalB)],
        new Map([
          ["a", new D(50)],
          ["b", new D(100)],
        ]),
      ).find((c) => c.supplierId === "a")!.moves.length;
    expect([conseil("100"), conseil("99.99")]).toEqual([1, 0]);
  });

  const fournisseur = (over: Partial<SpeedSupplier> = {}): SpeedSupplier => ({
    delivery: "2026-11-03",
    chosen: null,
    francoReached: true,
    francoEur: null,
    francoOther: false,
    ...over,
  });
  const plusRapide = (panier: CartLineForAdvice[], a: SpeedSupplier, b?: SpeedSupplier) =>
    fasterAdvice(panier, new Map([["a", a], ...(b ? [["b", b] as const] : [])])).map((m) => `${m.to}:${m.reason}`);
  it("plus rapide ailleurs : seulement si le franco est atteint avec cette ligne", () => {
    const tard = fournisseur({ delivery: "2026-11-05" });
    const sousFranco = fournisseur({ francoReached: false, francoEur: new D(10) });
    expect(plusRapide([ligne("a", "9", { b: "9.50" })], tard, sousFranco)).toEqual([]);
    expect(plusRapide([ligne("a", "9", { b: "10" })], tard, sousFranco)).toEqual(["b:plus_tard"]);
    const panier = [ligne("a", "9", { b: "4.50" }), ligne("b", "5")];
    expect(plusRapide(panier, tard, sousFranco)).toEqual([]);
  });
  it("commande en attente du franco : jamais proposée chez un fournisseur qui livre plus tard ou inconnu", () => {
    const attend = fournisseur({ francoReached: false });
    const panier = [ligne("a", "9", { b: "9" })];
    expect(plusRapide(panier, attend, fournisseur())).toEqual(["b:franco"]);
    expect(plusRapide(panier, attend, fournisseur({ delivery: "2026-11-04" }))).toEqual([]);
    expect(plusRapide(panier, attend)).toEqual([]);
    expect(plusRapide([ligne("a", "9", { a: "8" })], attend)).toEqual([]);
  });

  it("franco d'un euro, franco à zéro", () => {
    expect(francoOf({ minOrderHt: "1" })).toEqual({ unit: "eur", min: "1" });
    expect(francoOf({ minOrderHt: "0" })).toBeNull();
    expect(francoOf({ minOrderHt: "50", minOrderQuantity: "0", minOrderUnit: "bouteille" })?.unit).toBe("eur");
  });
  it("99,99 € sur 100 € : 99 %, jamais 100 % tant qu'il manque un centime", () => {
    const etat = (ht: string) =>
      francoStatus({ unit: "eur", min: "100" }, [{ item: { unit: "kg" }, stockQty: "1", ht }]);
    expect(etat("99.99")).toMatchObject({ ok: false, progress: { pct: 99, tone: "warning" } });
    expect(etat("100")).toMatchObject({ ok: true, progress: { pct: 100, tone: "success" } });
    expect([etat("50").progress.tone, etat("49.99").progress.tone]).toEqual(["warning", "danger"]);
  });
  it("un liquide au kilo ou une contenance incomplète ne compte pas comme une bouteille", () => {
    const compte = (unit: string, netQuantity: string | null, netUnit: string | null) =>
      lineFrancoQuantity("bouteille", { unit, netQuantity, netUnit }, "6")?.toString() ?? null;
    expect([compte("pièce", "75", "cl"), compte("kg", "75", "cl"), compte("pièce", null, "cl")]).toEqual([
      "6",
      null,
      null,
    ]);
  });

  const rythme = (deliveryDays: number[], leadTimeDays: number | null) => ({
    deliveryDays,
    cutoff: null,
    leadTimeDays,
  });
  it("rythme d'un fournisseur : un seul jour de livraison suffit, délai nul = le jour même", () => {
    expect([hasRhythm(rythme([3], null)), hasRhythm(rythme([], null))]).toEqual([true, false]);
    expect(orderForDeliveryLabel(rythme([], 0))).toBe("livre tous les jours, le jour même");
    expect(orderForDeliveryPairs(rythme([1, 3], 0))).toEqual([
      { order: 1, delivery: 1 },
      { order: 3, delivery: 3 },
    ]);
  });
  it("commande récurrente déjà préparée aujourd'hui : la suivante est demain", () => {
    const tous = [1, 2, 3, 4, 5, 6, 7];
    expect(nextPreparation(tous, "2026-11-02", "2026-11-02")).toBe("2026-11-03");
    expect(nextPreparation(tous, "2026-11-01", "2026-11-02")).toBe("2026-11-02");
  });
  it("jour sans chiffre d'affaires connu : il n'ajoute rien à la prévision", () => {
    const lundi = new Map([[1, new D(500)]]);
    const prevu = (jours: string[]) => forecastConsumption(new D(10), new D(1000), jours, lundi, new Set())?.toString();
    expect([prevu(["2026-11-02"]), prevu(["2026-11-02", "2026-11-03"])]).toEqual(["5", "5"]);
  });
  it("prix au colis : à vérifier seulement quand l'ancien prix ne colle pas", () => {
    const article = { name: "Eau", unit: "bouteille", packSize: null } as Parameters<typeof packInItemUnit>[2];
    const lu = (ancien: string | null) => packInItemUnit("12", "carton de 6", article, ancien);
    expect([lu(null), lu("2"), lu("50")]).toEqual([
      { size: "6", doubt: false },
      { size: "6", doubt: false },
      { size: "6", doubt: true },
    ]);
  });
  it("les quatre critères de la note fournisseur pèsent 35, 35, 20 et 10", () => {
    expect(Object.values(SUPPLIER_SCORE_WEIGHTS)).toEqual([35, 35, 20, 10]);
  });
});

describe("ligne de facture", () => {
  const article = (id: string, name: string) => ({
    id,
    name,
    unit: "kg",
    packSize: null,
    aliases: [],
    references: [],
  });
  it("le produit du même nom passe devant un voisin, et se relie seul", () => {
    const articles = [article("1", "Saumon fumé tranché"), article("2", "Saumon entier")];
    const l = { label: "SAUMON ENTIER", quantity: "1" };
    expect(matchInvoiceLine(l, "X", articles, new Map())).toMatchObject({ kind: "lie", itemId: "2" });
  });
  it("nom trop vague : les produits possibles, le plus proche d'abord", () => {
    const articles = [article("1", "Filet de saumon fumé"), article("2", "Saumon fumé"), article("3", "Farine")];
    const r = matchInvoiceLine({ label: "Saumon", quantity: "1" }, "X", articles, new Map());
    expect(r.kind).toBe("a_confirmer");
    const notes = r.kind === "a_confirmer" ? r.suggestions.map((s) => s.score) : [];
    expect(notes).toEqual([...notes].sort((a, b) => b - a));
    expect(notes.every((n) => n > 0 && n <= 1)).toBe(true);
  });
  it("ligne offerte : prix zéro ; prix au kilo à six décimales", () => {
    const prix = (lineHt: string, quantity: string) =>
      priceInStockUnit({ label: "x", quantity, unit: "kg", lineHt }, { unit: "kg", packSize: null }).unitPriceHt;
    expect([prix("0", "2"), prix("10", "3")]).toEqual(["0", "3.333333"]);
  });
  it("une quantité d'un, et une quantité vide avec un prix", () => {
    const prix = (over: object) =>
      priceInStockUnit({ label: "x", quantity: "1", unit: "kg", ...over }, { unit: "kg", packSize: null });
    expect(prix({ lineHt: "8.00", unitPriceHt: "9.00" })).toEqual({ quantity: "1", unitPriceHt: "8" });
    expect(prix({ quantity: "", unitPriceHt: "9.00" })).toEqual({ quantity: "1", unitPriceHt: "9" });
  });
});

describe("ratio matière", () => {
  const m = (v: string) => Money.of(v);
  const produit = (category: string, actual: string, theoretical: string): FoodCostRow => ({
    category,
    covered: true,
    values: {
      opening: m("0"),
      purchased: m("0"),
      closing: m("0"),
      actual: m(actual),
      lost: m("0"),
      theoretical: m(theoretical),
      unexplained: m("0"),
    },
  });
  const chiffres = (daysWithSales: number, theoreticalMissing = false) =>
    foodCostFigures({
      rows: [produit("food", "300", "250"), produit("beverage", "33.33", "30")],
      sales: { amountHt: m("1000"), daysWithSales, sources: ["Caisse"], lastSyncAt: null },
      period: { from: "2026-11-01", to: "2026-11-30" },
      periodDays: 30,
      stockReliability: "high",
      theoreticalMissing,
      isDemo: false,
    });
  it("à un dixième de point, boissons comprises", () => {
    const f = chiffres(30);
    expect([f.actualRatio.value, f.theoreticalRatio.value, f.gapPts.value]).toEqual(["33.3", "28.0", "5.3"]);
    expect([f.food.value, f.drinks.value]).toEqual(["300.00", "33.33"]);
  });
  it("pourcentage arrondi à la source, pas seulement à l'affichage", () => {
    expect(ratioPct(m("33.33"), m("100"))?.toString()).toBe("33.3");
  });
  it("aucune vente reliée à une fiche : pas de ratio théorique, pas zéro", () => {
    expect(chiffres(30, true).theoreticalRatio).toMatchObject({ value: null, status: "missing" });
  });
  it("fiabilité : complète sur tous les jours, moyenne à la moitié, faible en dessous", () => {
    const f = [30, 29, 15, 14].map((j) => chiffres(j));
    expect(f.map((x) => x.actualRatio.reliability)).toEqual(["high", "medium", "medium", "low"]);
    expect(f[0]!.actualRatio.warnings).toEqual([]);
  });
});

describe("prélèvements", () => {
  it("aucun prélèvement le Vendredi saint ni le lundi de Pâques", () => {
    const fermes = ["2026-04-03", "2026-04-06", "2027-03-26", "2027-03-29", "2028-04-14", "2028-04-17"];
    // Années où la règle de Pâques a une exception.
    fermes.push("2038-04-23", "2038-04-26", "2049-04-16", "2049-04-19");
    expect(fermes.filter(isBankDay)).toEqual([]);
    expect(["2026-04-02", "2026-04-07", "2049-04-15", "2049-04-20"].filter(isBankDay)).toHaveLength(4);
  });
  it("période gratuite finie aujourd'hui : le mois se paie tout de suite", () => {
    expect(firstBilling("2026-11-15", "2026-11-15")).toEqual({
      from: "2026-11-15",
      to: "2026-12-31",
      by: "virement",
      collectOn: "2026-11-15",
    });
  });

  const JOUR = 86_400_000;
  const T0 = new Date("2026-11-02T00:00:00Z");
  const dans = (jours: number) => new Date(T0.getTime() + jours * JOUR);
  it("une demi-journée restante se lit « 1 jour », jamais « 0 »", () => {
    const compte: BillingFacts = {
      offer: "launch" as BillingFacts["offer"],
      freeUntil: dans(0.5),
      live: 0,
      ended: 0,
      blocksFrom: null,
      missingSince: null,
      reminders: {},
    };
    expect(billingState(compte, T0, true)).toMatchObject({ kind: "gratuit", daysLeft: 1 });
  });
  it("délai d'un restaurant sans abonnement : oublié après soixante jours, pas avant", () => {
    const deja = { [MARK.missing]: T0.toISOString() };
    expect([missingStart(deja, dans(60)).first, missingStart(deja, dans(60.5)).first]).toEqual([false, true]);
  });

  const fichier = (over: Partial<SepaFile> = {}): SepaFile => ({
    reference: "R1",
    createdAt: new Date("2026-11-10T08:00:00Z"),
    collectOn: "2026-11-20",
    creditor: { name: "Éditeur", iban: "FR7630006000011234567890189", id: "FR00ZZZ000000" },
    version: "08",
    debits: [
      {
        number: "F".repeat(40),
        amountCents: 100,
        rum: "M1",
        signedOn: "2026-10-01",
        debtor: "S".repeat(80),
        iban: "FR7630006000011234567890189",
      },
    ],
    ...over,
  });
  it("fichier de la banque : longueurs maximales de la norme, date complète, jamais vide", () => {
    const xml = sepaXml(fichier());
    expect(/<EndToEndId>(F+)</.exec(xml)![1]).toHaveLength(35);
    expect(/<Dbtr><Nm>(S+)</.exec(xml)![1]).toHaveLength(70);
    expect(xml).toContain("<CreDtTm>2026-11-10T08:00:00</CreDtTm>");
    expect(() => sepaXml(fichier({ debits: [] }))).toThrow("Aucun prélèvement");
  });
  it("IBAN français trop long : le message dit qu'il y a des caractères en trop", () => {
    expect(checkIban("FR76 3000 6000 0112 3456 7890 1899")).toMatchObject({
      error: expect.stringContaining("en trop"),
    });
  });
});
