import { describe, expect, it } from "vitest";
import {
  bumpAllPrices, bumpPrice, cardEditsSchema, cardFileName, cleanEdits, fittedSize, fontFromName, isPrice, layoutItems, parseItems, placement, type CardItem,
} from "@/lib/carte/rules";

const item = (o: Partial<CardItem> = {}): CardItem => ({
  id: "p1-0", page: 1, x: 70, y: 200, w: 60, size: 12, font: { serif: true, bold: false, italic: false }, color: "#222222", bg: "#ffffff", text: "Plat du jour", ...o,
});

describe("ma carte : prix", () => {
  it("reconnaît un prix seul, pas un texte qui contient un nombre", () => {
    for (const t of ["9,50 €", "11 €", "24€", "12", "12.5", "€ 18", "7,5", "10 euros"]) expect(isPrice(t), t).toBe(true);
    for (const t of ["Menu 2 plats", "Entrecôte 300 g", "2026", "", "12 € / 15 €"]) expect(isPrice(t), t).toBe(t === "2026");
  });
  it("hausse en centimes entiers, arrondie au-dessus, au même format", () => {
    expect(bumpPrice("9,50 €", 30, "0.1")).toBe("9,80 €"); // 9,785 → 9,80
    expect(bumpPrice("11 €", 30, "0.5")).toBe("11,50 €"); // 11,33 → 11,50
    expect(bumpPrice("24€", 50, "0.5")).toBe("25,50€"); // 25,20 → 25,50
    expect(bumpPrice("20 €", 50, "0.01")).toBe("21 €");
    expect(bumpPrice("12.5", 100, "0.01")).toBe("13.75");
    expect(bumpPrice("10,00 €", -100, "0.01")).toBe("9,00 €");
    expect(bumpPrice("Velouté", 30, "0.1")).toBeNull();
    // 0,1 + 0,2 en flottant ne doit jamais apparaître.
    expect(bumpPrice("0,10 €", 1000, "0.01")).toBe("0,20 €");
  });
  it("toute la carte : seuls les prix changent, sur le texte déjà modifié", () => {
    const items = [item({ id: "p1-0", text: "Velouté" }), item({ id: "p1-1", text: "9,50 €" }), item({ id: "p1-2", text: "11 €" })];
    const r = bumpAllPrices(items, { "p1-2": "12 €" }, 50, "0.1");
    expect(r.changed).toBe(2);
    expect(r.edits).toEqual({ "p1-1": "10,00 €", "p1-2": "12,60 €" });
  });
});

describe("ma carte : textes", () => {
  it("police lue depuis le nom PostScript", () => {
    expect(fontFromName("ABCDEF+Montserrat-SemiBoldItalic")).toMatchObject({ serif: false, bold: true, italic: true });
    expect(fontFromName("Times-Roman")).toMatchObject({ serif: true, bold: false, italic: false });
    expect(fontFromName("PlayfairDisplay-Bold")).toMatchObject({ serif: true, bold: true, italic: false });
    expect(fontFromName("g_d0_f1", "serif").serif).toBe(true);
    expect(fontFromName("Helvetica-Oblique", "serif").serif).toBe(false);
  });
  it("texte plus long : taille réduite jusqu'à 60 % au plus", () => {
    const it0 = item({ w: 60 });
    expect(fittedSize(it0, "Plat")).toBe(12);
    const long = fittedSize(it0, "Plat du jour avec une très longue description");
    expect(long).toBeLessThan(12);
    expect(long).toBeGreaterThanOrEqual(7.2);
  });
  it("colonne de prix calée à droite : un prix plus long s'étend vers la gauche", () => {
    const items = layoutItems([
      item({ id: "p1-1", x: 490, w: 30, y: 200, text: "9,50 €" }), item({ id: "p1-2", x: 498, w: 22, y: 230, text: "11 €" }), item({ id: "p1-3", x: 485, w: 35, y: 260, text: "10,50 €" }),
      item({ id: "p1-4", x: 70, w: 100, y: 200, text: "Velouté" }),
    ], { 1: 595 });
    expect(items.filter((i) => i.align === "right").map((i) => i.id)).toEqual(["p1-1", "p1-2", "p1-3"]);
    const p = placement(items[1]!, 30);
    expect(p.drawX).toBe(490);
    expect(p.box.x + p.box.w).toBeGreaterThan(520);
    expect(placement(items[3]!, 150).drawX).toBe(70);
    // Textes alignés à gauche (même bord gauche) : pas de calage à droite.
    expect(layoutItems([item({ id: "p1-1", x: 70, w: 30, y: 100 }), item({ id: "p1-2", x: 70, w: 30, y: 130 }), item({ id: "p1-3", x: 70, w: 30, y: 160 })], { 1: 595 }).some((i) => i.align)).toBe(false);
  });
  it("place libre : jusqu'au prix de la même ligne, ou jusqu'à la marge ; titre centré", () => {
    const [name, price, title] = layoutItems([
      item({ id: "p1-0", x: 70, w: 120, y: 200 }), item({ id: "p1-1", x: 470, w: 30, y: 200, text: "9 €" }),
      item({ id: "p1-2", x: 247.5, w: 100, y: 80, size: 30, text: "LA CARTE" }),
    ], { 1: 595 });
    expect(name!.room).toBeCloseTo(470 - 9.6 - 70, 1);
    expect(price!.room).toBeCloseTo(595 - 35.7 - 470, 1);
    expect(title!.align).toBe("center");
    expect(placement(title!, 200).drawX).toBeCloseTo(197.5, 1);
    // Un texte plus long tient dans la place libre sans être réduit.
    expect(fittedSize(name!, "Velouté de potimarron, noisettes torréfiées")).toBe(12);
  });
  it("modifications : identifiants contrôlés, textes inchangés retirés, éléments mal formés écartés", () => {
    expect(cardEditsSchema.safeParse({ "p1-0": "x" }).success).toBe(true);
    expect(cardEditsSchema.safeParse(JSON.parse("{\"__proto__\": \"x\", \"titre\": \"y\"}")).success).toBe(false);
    expect(cardEditsSchema.safeParse({ "p1-0": "x".repeat(301) }).success).toBe(false);
    const items = [item()];
    expect(cleanEdits(items, { "p1-0": "  Plat   du jour ", "p9-9": "fantôme" })).toEqual({});
    expect(cleanEdits(items, { "p1-0": "Plat de la semaine" })).toEqual({ "p1-0": "Plat de la semaine" });
    expect(parseItems([item(), { ...item(), color: "rouge" }, null]).length).toBe(1);
  });
  it("nom du fichier exporté", () => {
    expect(cardFileName("Carte d'hiver 2026")).toBe("carte-d-hiver-2026.pdf");
    expect(cardFileName("Été")).toBe("carte-ete.pdf");
  });
});
