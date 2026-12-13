import { describe, expect, it } from "vitest";
import { activeCard, covers, effectiveSchedule, parseSchedule, presetSchedule, readSchedule, scheduleLabel, spanDays, type CardSchedule } from "@/lib/carte/schedule";
import { changePrices, parsePriceHistory, priceDiff, priceSections, pushPriceHistory } from "@/lib/carte/prices";
import { buildFoodMenus, infoLocationName, toMoney } from "@/lib/google/food-menus";
import { readSections } from "@/lib/carte/chat";
import { emptyLayout } from "@/lib/carte/layout";
import type { CardItem } from "@/lib/carte/rules";

const item = (id: string, x: number, y: number, text: string, extra: Partial<CardItem> = {}): CardItem => ({
  id, page: 1, x, y, w: text.length * 6, size: 12, font: { serif: false, bold: false, italic: false }, color: "#000000", bg: "#ffffff", text, ...extra,
});
// Carte fictive : deux rubriques, un plat sans prix.
const items: CardItem[] = [
  item("p1-0", 60, 100, "ENTRÉES", { size: 16, w: 80 }),
  item("p1-1", 60, 130, "Velouté de potimarron"), item("p1-2", 400, 130, "9,50 €", { w: 36, align: "right" }),
  item("p1-3", 60, 145, "crème de noisette", { size: 9, font: { serif: false, bold: false, italic: true } }),
  item("p1-4", 60, 170, "Terrine maison"), item("p1-5", 400, 170, "10 €", { w: 24, align: "right" }),
  item("p1-6", 60, 220, "DESSERTS", { size: 16, w: 80 }),
  item("p1-7", 60, 250, "Tarte au citron"), item("p1-8", 400, 250, "8 €", { w: 18, align: "right" }),
  item("p1-9", 60, 275, "Mousse au chocolat"), item("p1-10", 400, 275, "7,50 €", { w: 36, align: "right" }),
];
const st = () => ({ edits: {}, layout: emptyLayout() });

describe("cartes de l'année : dates", () => {
  const winter: CardSchedule = { from: "2026-12-21", to: "2027-03-19", yearly: true };
  it("dates chaque année, passage du 1er janvier, une seule fois", () => {
    expect(covers(winter, "2027-01-05")).toBe(true);
    expect(covers(winter, "2030-12-25")).toBe(true);
    expect(covers(winter, "2027-06-01")).toBe(false);
    const once = { from: "2027-02-12", to: "2027-02-15", yearly: false };
    expect(covers(once, "2027-02-14")).toBe(true);
    expect(covers(once, "2028-02-14")).toBe(false);
    expect(spanDays(once)).toBe(4);
    expect(spanDays(winter)).toBe(89);
  });
  it("relecture et saisie : dates impossibles refusées, fin avant début refusée une seule fois", () => {
    expect(parseSchedule({ from: "2027-02-30", to: "2027-03-01", yearly: false })).toBeNull();
    expect(parseSchedule({ from: "2027-03-01", to: "2027-02-01", yearly: false })).toBeNull();
    expect(readSchedule({ from: "2027-03-01", to: "", yearly: true })).toEqual({ ok: false, message: "Choisissez les deux dates." });
    expect(readSchedule({})).toEqual({ ok: true, schedule: null });
    expect(presetSchedule("hiver", "2026-12-13")).toEqual({ from: "2026-12-01", to: "2027-02-28", yearly: true });
    expect(presetSchedule("inconnu", "2026-12-13")).toBeNull();
    expect(scheduleLabel({ from: "2027-02-12", to: "2027-02-15", yearly: true })).toBe("12 févr. → 15 févr. · chaque année");
  });
  it("carte du jour : la plus courte gagne, la saison compte, sinon la carte sans dates", () => {
    const d = (iso: string) => new Date(iso);
    const cards = [
      { id: "base", schedule: null, season: null, updatedAt: d("2026-11-01") },
      { id: "hiver", schedule: null, season: "hiver" as const, updatedAt: d("2026-10-01") },
      { id: "valentin", schedule: { from: "2027-02-12", to: "2027-02-15", yearly: true }, season: null, updatedAt: d("2026-09-01") },
    ];
    expect(activeCard(cards, "2027-02-14")?.id).toBe("valentin");
    expect(activeCard(cards, "2027-01-10")?.id).toBe("hiver");
    expect(activeCard(cards, "2027-07-10")?.id).toBe("base");
    expect(activeCard(cards.slice(1), "2027-07-10")?.id).toBe("hiver");
    expect(activeCard([], "2027-07-10")).toBeNull();
    // Entre deux saisons, sans carte sans dates : la saison finie le plus récemment reste, jamais la Saint-Valentin.
    const seasons = [{ ...cards[1]!, updatedAt: d("2026-01-01") }, { id: "ete", schedule: null, season: "ete" as const, updatedAt: d("2026-01-01") }, cards[2]!];
    expect(activeCard(seasons, "2026-10-13")?.id).toBe("ete");
    expect(activeCard(seasons, "2026-12-13")?.id).toBe("hiver");
    expect(activeCard(seasons, "2027-04-01")?.id).toBe("hiver");
    expect(effectiveSchedule({ schedule: null, season: "ete" })).toEqual({ from: "2001-06-01", to: "2001-08-31", yearly: true });
  });
});

describe("cartes de l'année : prix", () => {
  it("rubriques avec prix et hausse limitée à une rubrique", () => {
    expect(priceSections(items, st()).map((s) => [s.title, s.count])).toEqual([["ENTRÉES", 2], ["DESSERTS", 2]]);
    const key = priceSections(items, st())[1]!.key;
    const r = changePrices(items, st(), key, { percentTenths: 100 }, "0.1");
    expect(r.changed).toBe(2);
    expect(r.state.edits).toEqual({ "p1-8": "8,80 €", "p1-10": "8,30 €" });
    expect(changePrices(items, st(), null, { euroCents: 100 }, "0.01").changed).toBe(4);
  });
  it("historique : nom du plat, ancien et nouveau prix ; 100 enregistrements au plus", () => {
    const after = { edits: { "p1-5": "11 €", "p1-7": "Tarte citron meringuée" }, layout: emptyLayout() };
    expect(priceDiff(items, st(), after)).toEqual([{ name: "Terrine maison", from: "10 €", to: "11 €" }]);
    let h = parsePriceHistory([{ at: "2026-12-01T10:00:00Z", by: null, changes: [{ name: "X", from: "1 €", to: "2 €" }] }, { bad: true }]);
    expect(h).toHaveLength(1);
    for (let i = 0; i < 120; i++) h = pushPriceHistory(h, { at: `2026-12-02T10:${String(i % 60).padStart(2, "0")}:00Z`, by: null, changes: [{ name: "Y", from: "1 €", to: "2 €" }] });
    expect(h).toHaveLength(100);
    expect(pushPriceHistory(h, { at: "x", by: null, changes: [] })).toBe(h);
  });
});

describe("menu sur la fiche Google", () => {
  it("prix au format Google, rubriques, description, allergènes vérifiés seulement, plats sans prix écartés", () => {
    expect(toMoney("9,50 €")).toEqual({ currencyCode: "EUR", units: "9", nanos: 500_000_000 });
    expect(toMoney("12")).toEqual({ currencyCode: "EUR", units: "12" });
    expect(toMoney("Velouté")).toBeNull();
    const its = [...items, item("p1-11", 60, 300, "Assiette de saison")];
    const b = buildFoodMenus({
      title: "Carte d'hiver", sections: readSections(its, st()), sourceUrl: "https://altair.test/carte/abc",
      allergens: [{ name: "Tarte au citron", contains: ["gluten", "oeufs", "lait", "celeri"], verified: true }, { name: "Mousse au chocolat", contains: ["lait"], verified: false }],
    });
    expect(b.dishes).toBe(4);
    expect(b.skipped).toEqual(["Assiette de saison"]);
    const menu = b.body.menus[0] as { labels: { displayName: string }[]; sourceUrl: string; sections: { labels: { displayName: string }[]; items: { labels: { displayName: string; description?: string }[]; attributes: { price: unknown; allergen?: string[] } }[] }[] };
    expect(menu.labels[0]!.displayName).toBe("Carte d'hiver");
    expect(menu.sourceUrl).toBe("https://altair.test/carte/abc");
    expect(menu.sections.map((s) => s.labels[0]!.displayName)).toEqual(["ENTRÉES", "DESSERTS"]);
    expect(menu.sections[0]!.items[0]!.labels[0]).toEqual({ displayName: "Velouté de potimarron", languageCode: "fr", description: "crème de noisette" });
    expect(menu.sections[1]!.items[0]!.attributes.allergen).toEqual(["WHEAT", "EGG", "DAIRY"]);
    expect(menu.sections[1]!.items[1]!.attributes.allergen).toBeUndefined();
    expect(buildFoodMenus({ title: "Carte d'hiver", sections: readSections(its, st()) }).hash).not.toBe(b.hash);
    expect(infoLocationName("accounts/1/locations/10")).toBe("locations/10");
  });
});
