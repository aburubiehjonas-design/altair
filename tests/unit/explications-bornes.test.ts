/** « En bref » du bénéfice : phrases exactes de part et d'autre des repères, calculées à la main (tour 161). */
import { describe, expect, it } from "vitest";
import { explainProfit, type Figure, type ProfitLine } from "@/lib/finance";
import type { DishProfitResult } from "@/lib/finance/dish-profit";

const f = (value: string | null) => ({ value }) as Figure;
type Valeurs = [
  ca: string | null,
  march: string | null,
  sal: string | null,
  avant: string | null,
  apres: string | null,
];
const ligne = ([ca, march, sal, avant, apres]: Valeurs, autres: string | null = "100"): ProfitLine => ({
  revenueHt: f(ca),
  costOfGoods: f(march),
  payroll: f(sal),
  otherCharges: f(autres),
  profitBeforeTax: f(avant),
  tax: f(null),
  profitAfterTax: f(apres),
  netMargin: f(null),
});
type Entree = Parameters<typeof explainProfit>[0];
const dire = (total: Valeurs, reste: Omit<Entree, "total"> = {}) =>
  explainProfit({ total: ligne(total), ...reste }).map((e) => `${e.tone} | ${e.text.replace(/\s/g, " ")}`);
const BASE: Valeurs = ["1000", "300", "350", "250", "212.5"];

describe("bénéfice et repères", () => {
  it("pile sur les repères : tout est bon, rien sur le total marchandises + salaires", () => {
    expect(dire(BASE)).toEqual([
      "good | Bénéfice : 212,50 € après impôt, soit 21,3 % du CA HT.",
      "good | Marchandises : 30,0 % du CA (repère 30,0 % max).",
      "good | Salaires : 35,0 % du CA (repère 35,0 % max).",
    ]);
  });

  it("un euro de trop de chaque côté : les trois repères le disent", () => {
    expect(dire(["1000", "301", "351", "248", "210.8"]).slice(1)).toEqual([
      "warning | Marchandises : 30,1 % du CA, au-dessus du repère de 30,0 %.",
      "warning | Salaires : 35,1 % du CA, au-dessus du repère de 35,0 %.",
      "warning | Marchandises + salaires : 65,2 % du CA, au-dessus du repère de 65,0 %.",
    ]);
  });

  it("perte, ventes négatives, ventes nulles, coûts inconnus", () => {
    expect(dire(["1000", null, null, "-50", "-50"])).toEqual([
      "bad | Perte : 50,00 € après impôt, pour 1 000,00 € de CA HT.",
    ]);
    // Plus de remboursements que de ventes : aucun pourcentage n'a de sens.
    expect(dire(["-100", "30", "35", "10", "8.5"])).toEqual(["good | Bénéfice : 8,50 € après impôt."]);
    const rien = [
      "warning | Aucune vente connue sur cette période. Vérifiez les dates, ou importez les ventes de ces jours.",
    ];
    expect(dire(["0", "300", "350", "1", "1"])).toEqual(rien);
    expect(dire([null, "300", "350", "1", "1"])).toEqual(rien);
    expect(dire(["1000", null, null, "10", null])).toEqual([]);
    expect(dire(["1000", null, null, null, "10"])).toEqual([]);
  });
});

describe("comparaison", () => {
  const vs = (total: Valeurs, avant: Valeurs, autres = "100") =>
    dire(total, { compare: { line: ligne(avant, autres), label: "octobre" } })[1];

  it("les deux effets les plus forts, signés, les marchandises et salaires comptés à l'envers", () => {
    // CA +100 (effet +100), salaires +50 (effet −50), marchandises +30 (effet −30) : +20 en tout.
    expect(vs(BASE, ["900", "270", "300", "230", "195.5"])).toBe(
      "good | Avant impôt : +20,00 € vs octobre (CA +100,00 €, salaires +50,00 €).",
    );
    expect(vs(BASE, ["1000", "290", "350", "270", "229.5"], "90")).toBe(
      "bad | Avant impôt : −20,00 € vs octobre (marchandises +10,00 €, autres charges +10,00 €).",
    );
    expect(vs(BASE, BASE)).toBe("neutral | Avant impôt : identique à octobre.");
    expect(vs(BASE, ["1000", "300", "350", "240", "204"])).toBe("good | Avant impôt : +10,00 € vs octobre.");
  });

  it("comparaison sans bénéfice ou sans ventes : rien n'est dit", () => {
    expect(vs(BASE, ["900", "270", "300", null, null])).toMatch(/^good \| Marchandises/);
    expect(vs(BASE, [null, "270", "300", "10", "10"])).toMatch(/^good \| Marchandises/);
  });

  it("coût connu avant, inconnu maintenant : dit, et le bénéfice perd sa pastille verte", () => {
    const l = dire(["1000", "300", null, "600", "510"], { compare: { line: ligne(BASE), label: "octobre" } });
    expect(l[0]).toBe("neutral | Bénéfice : 510,00 € après impôt, soit 51,0 % du CA HT.");
    expect(l[1]).toBe("warning | Pas encore de chiffre pour : salaires. Le bénéfice est donc trop beau.");
    expect(l[2]).toBe("neutral | Avant impôt : +350,00 € vs octobre.");
  });

  it("factures d'achat sans doute manquantes : sous la moitié de la part habituelle seulement", () => {
    const l = (march: string) =>
      dire(["1000", march, "350", "400", "340"], { compare: { line: ligne(BASE), label: "octobre" } });
    expect(l("149")).toContain(
      "warning | Marchandises : 14,9 % du CA, contre 30,0 % sur la période comparée. Des factures d'achat manquent sans doute : le bénéfice est trop beau.",
    );
    expect(l("149")[0]).toMatch(/^neutral/);
    expect(l("150")).toContain("good | Marchandises : 15,0 % du CA (repère 30,0 % max).");
    expect(l("150")[0]).toMatch(/^good/);
  });
});

describe("tranches et plats", () => {
  const tranche = (label: string, from: string, to: string, apres: string | null, ca: string | null = "100") =>
    ({ label, period: { from, to }, line: ligne([ca, null, null, apres, apres]) }) as unknown as NonNullable<
      Entree["rows"]
    >[number];
  const phrase = (rows: ReturnType<typeof tranche>[]) =>
    dire(["1000", null, null, null, null], { rows, compare: null }).filter((x) => x.includes("Meilleur"));

  it("meilleure et moins bonne tranche ; une tranche incomplète ne concourt pas", () => {
    const dec = tranche("décembre", "2026-12-01", "2026-12-31", "50");
    const fev = tranche("février", "2026-02-01", "2026-02-28", "10");
    expect(phrase([fev, dec])).toEqual([
      "neutral | Meilleur : décembre (50,00 € après impôt). Moins bon : février (10,00 €).",
    ]);
    // 27 jours face à 31 : quatre jours de moins, écartée.
    expect(phrase([tranche("mars", "2026-03-01", "2026-03-27", "10"), dec])).toEqual([]);
    expect(phrase([dec])).toEqual([]);
    expect(phrase([dec, tranche("octobre", "2026-10-01", "2026-10-31", "50")])).toEqual([]);
    expect(phrase([dec, tranche("octobre", "2026-10-01", "2026-10-31", "5", "0")])).toEqual([]);
    expect(phrase([dec, tranche("octobre", "2026-10-01", "2026-10-31", "5", null)])).toEqual([]);
    expect(phrase([dec, tranche("octobre", "2026-10-01", "2026-10-31", null)])).toEqual([]);
  });

  it("la tolérance de trois jours commence à 28 jours", () => {
    const de = (jours: number, apres: string) =>
      tranche(`${jours} j`, "2026-12-01", `2026-12-${String(jours).padStart(2, "0")}`, apres);
    expect(phrase([de(28, "9"), de(25, "5")])).toHaveLength(1);
    expect(phrase([de(28, "9"), de(24, "5")])).toHaveLength(0);
    expect(phrase([de(27, "9"), de(26, "5")])).toHaveLength(0);
    expect(phrase([de(7, "9"), de(6, "5")])).toHaveLength(0);
  });

  const plat = (label: string, total: string | null, unite: string | null) =>
    ({ label, profitAfterTax: total, unitProfitAfterTax: unite }) as DishProfitResult["rows"][number];
  const plats = (rows: DishProfitResult["rows"], gap: DishProfitResult["materialGap"] = null) =>
    dire(["1000", null, null, null, null], { dishes: { rows, materialGap: gap } as DishProfitResult });

  it("plat le plus rentable, plat qui fait perdre de l'argent", () => {
    expect(plats([plat("Risotto", "80", "4"), plat("Sans coût", null, null), plat("Burger", "-6", "-1.5")])).toEqual([
      "neutral | Plat le plus rentable : Risotto, 80,00 € après impôt (4,00 € par assiette).",
      "bad | Burger fait perdre de l'argent : 1,50 € par assiette.",
    ]);
    expect(plats([plat("Risotto", "80", "4"), plat("Burger", "0", "0")])).toHaveLength(1);
    expect(plats([plat("Burger", "-6", "-1.5")])).toHaveLength(1);
    expect(plats([plat("Sans coût", null, null)])).toEqual([]);
  });

  it("écart avec les fiches techniques : signalé au-delà de 10 %", () => {
    const ecart = (diff: string | null, theoretical = "100") => plats([], { theoretical, actual: null, diff });
    expect(ecart("10")).toEqual([]);
    expect(ecart("11")).toEqual(["warning | 11,00 € de marchandises de plus que les fiches techniques (11,0 %)."]);
    expect(ecart("-50")).toEqual([]);
    expect(ecart("11", "0")).toEqual([]);
    expect(ecart(null)).toEqual([]);
  });
});
