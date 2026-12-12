import { describe, expect, it } from "vitest";
import { checkMentions, mentionScore } from "@/lib/carte/mentions";
import { canSellOut, parisDay, soldOutBoxes, soldOutToday, toggleSoldOut } from "@/lib/carte/sold-out";
import { emptyLayout } from "@/lib/carte/layout";
import type { CardItem } from "@/lib/carte/rules";

const by = (texts: string[]) => Object.fromEntries(checkMentions(texts).map((c) => [c.code, c]));

describe("mentions obligatoires de la carte (v0.380)", () => {
  it("signale « service compris » manquant et propose la phrase", () => {
    const m = by(["Velouté de potimarron", "9,50 €"]);
    expect(m.service!.status).toBe("manque");
    expect(m.service!.add).toMatch(/service compris/);
  });
  it("reconnaît « Prix nets, service compris »", () => {
    expect(by(["Prix nets, service compris"]).service!.status).toBe("ok");
  });
  it("demande l'origine des viandes quand la carte en sert", () => {
    const m = by(["Entrecôte grillée, frites", "24 €", "Prix nets, service compris"]);
    expect(m.viandes!.status).toBe("manque");
    expect(m.viandes!.examples).toEqual(["Entrecôte grillée, frites"]);
    expect(by(["Entrecôte grillée", "Origine de nos viandes : France"]).viandes!.status).toBe("verifier");
    expect(by(["Velouté de potimarron"]).viandes).toBeUndefined();
  });
  it("menus : boisson comprise ou non", () => {
    expect(by(["Menu du midi 19 €"]).boisson!.status).toBe("manque");
    expect(by(["Menu du midi 19 €", "Boisson non comprise"]).boisson!.status).toBe("ok");
    expect(by(["Tartare de saumon"]).boisson).toBeUndefined();
  });
  it("prix hors taxe interdits, allergènes et « maison » à vérifier", () => {
    const m = by(["Plat du jour 12 € HT", "Terrine maison"]);
    expect(m.ht!.status).toBe("manque");
    expect(m.allergenes!.status).toBe("verifier");
    expect(m.maison!.examples).toEqual(["Terrine maison"]);
    expect(by(["Liste des allergènes disponible sur demande"]).allergenes!.status).toBe("ok");
    expect(by(["Frites fait maison"]).maison).toBeUndefined();
  });
  it("compte les manques", () => {
    expect(mentionScore(checkMentions(["Menu 19 €", "Bavette"]))).toEqual({ missing: 3, toCheck: 1 });
  });
});

describe("plats épuisés du jour (v0.380)", () => {
  const now = new Date("2026-12-12T20:00:00Z");
  it("garde les épuisés du jour de Paris seulement", () => {
    const v = toggleSoldOut({}, "p1-2", true, now);
    expect(v).toEqual({ day: "2026-12-12", ids: ["p1-2"] });
    expect(soldOutToday(v, now)).toEqual(["p1-2"]);
    // Après minuit à Paris (23 h UTC en hiver), tout redevient disponible.
    expect(parisDay(new Date("2026-12-12T23:30:00Z"))).toBe("2026-12-13");
    expect(soldOutToday(v, new Date("2026-12-12T23:30:00Z"))).toEqual([]);
  });
  it("ajoute, retire, ignore les données illisibles", () => {
    let v = toggleSoldOut({}, "p1-2", true, now);
    v = toggleSoldOut(v, "p1-5", true, now);
    v = toggleSoldOut(v, "p1-2", false, now);
    expect(v.ids).toEqual(["p1-5"]);
    expect(soldOutToday({ day: "nimporte", ids: ["x"] }, now)).toEqual([]);
    expect(soldOutToday(null, now)).toEqual([]);
  });
  it("on marque un plat, pas un prix", () => {
    expect(canSellOut("Tartare de bœuf")).toBe(true);
    expect(canSellOut("14,50 €")).toBe(false);
    expect(canSellOut(" ")).toBe(false);
  });
  it("place du trait sur la carte en ligne", () => {
    const it: CardItem = { id: "p1-0", page: 1, x: 70, y: 200, w: 120, size: 13, font: { serif: true, bold: false, italic: false }, color: "#222222", bg: "#ffffff", text: "Velouté" };
    const [b] = soldOutBoxes([it], {}, emptyLayout(), ["p1-0", "p1-9"]);
    expect(b).toMatchObject({ id: "p1-0", page: 1, x: 70, w: 120, text: "Velouté" });
    expect(soldOutBoxes([it], { "p1-0": "" }, emptyLayout(), ["p1-0"])).toEqual([]);
  });
});
