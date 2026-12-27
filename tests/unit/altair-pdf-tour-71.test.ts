/** Tour 71 : réponses longues d'un formulaire, coupées en lignes et mises à la bonne taille. */
import { PDFDocument, PDFName, PDFString } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { fillFields } from "@/lib/pdf-engine/form-fields";
import { sharePart } from "@/lib/pdf-engine/over-annots";
import { fitText, memoPen, wrapText } from "@/lib/pdf-engine/form-text";

/** Police fictive : une lettre vaut un demi-point à la taille 1. */
const pen = memoPen((t) => t.length / 2, 1.2);
const done = <T>(g: Generator<unknown, T>) => {
  for (;;) {
    const s = g.next();
    if (s.done) return s.value;
  }
};

async function area(width: number, height: number, da = "/Helv 0 Tf 0 g") {
  const doc = await PDFDocument.create();
  const f = doc.getForm().createTextField("obs");
  f.enableMultiline();
  f.addToPage(doc.addPage([600, 600]), { x: 20, y: 200, width, height });
  for (const h of [f.acroField, ...f.acroField.getWidgets()]) h.dict.set(PDFName.of("DA"), PDFString.of(da));
  return { doc, f };
}

describe("lignes d'un champ", () => {
  it("coupe entre les mots, garde les retours et les espaces", () => {
    expect(wrapText("un deux trois\nfin", 4, pen)).toEqual(["un deux", "trois", "fin"]);
    expect(wrapText("a\n\nb", 4, pen)).toEqual(["a", "", "b"]);
    expect(wrapText("a  b", 4, pen)).toEqual(["a  b"]);
  });
  it("mot plus large que le cadre : coupé, rien ne se perd", () => {
    const rows = wrapText("il anticonstitutionnellement va", 4, pen);
    expect(rows.every((r) => r.length <= 8)).toBe(true);
    expect(rows.join("").replaceAll(" ", "")).toBe("ilanticonstitutionnellementva");
  });
  it("plus grande taille qui tient, sinon la plus petite et c'est dit", () => {
    const rooms = [{ width: 100.5, height: 30 }];
    const one = done(fitText("mot mot mot mot mot mot mot", true, rooms, 0, pen));
    expect(one.fits).toBe(true);
    expect(one.size).toBeGreaterThan(8);
    expect(one.text.replaceAll("\n", " ")).toBe("mot mot mot mot mot mot mot");
    expect(done(fitText("mot ".repeat(400), true, rooms, 0, pen))).toMatchObject({ size: 4, fits: false });
    expect(done(fitText("mot", true, rooms, 9, pen)).size).toBe(9);
    expect(done(fitText("abcdefghij", false, rooms, 0, pen))).toMatchObject({ size: 20, fits: true });
  });
});

describe("remplir une grande zone de texte", () => {
  it.each([
    [400, 100, "phrase assez ordinaire pour un formulaire "],
    [60, 20, "a "],
    [60, 20, "a"],
  ])("cadre de %i × %i : la valeur est entière", async (w, h, word) => {
    const { doc, f } = await area(w, h);
    const v = word.repeat(2000).slice(0, 2000).trim();
    const t0 = performance.now();
    expect(await fillFields(doc, [{ n: "obs", v }])).toEqual(w === 400 ? [] : ["obs"]);
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(f.getText()).toBe(v);
    expect(f.acroField.getWidgets()[0]!.getDefaultAppearance() ?? f.acroField.getDefaultAppearance()).toContain("0 Tf");
  });
  it("réglage du formulaire sans taille : le texte tient quand même dans le cadre", async () => {
    const { doc } = await area(300, 40, "0 g");
    expect(await fillFields(doc, [{ n: "obs", v: "Livraison à 8 h, sonner deux fois." }])).toEqual([]);
  });
  it("champs abîmés ou trop chargés : refusés clairement", async () => {
    const { doc, f } = await area(60, 20);
    const page = doc.getPage(0);
    for (let i = 0; i < 60; i++) f.addToPage(page, { x: 10, y: 10, width: 60, height: 20 });
    await expect(fillFields(doc, [{ n: "obs", v: "a ".repeat(1000) }])).rejects.toThrow("Trop de texte");
    const g = doc.getForm().createTextField("cases");
    g.addToPage(page, { x: 10, y: 10, width: 60, height: 20 });
    g.setMaxLength(8);
    g.enableCombing();
    g.acroField.setMaxLength(5_000);
    await expect(fillFields(doc, [{ n: "cases", v: "12" }])).rejects.toThrow("est abîmé");
    g.acroField.setMaxLength(8);
    expect(await fillFields(doc, [{ n: "cases", v: "12" }])).toEqual([]);
  });
});

it("part d'un cadre couverte par un autre", () => {
  const a = { x: 0, y: 0, w: 2, h: 2 };
  expect(sharePart(a, { x: 1, y: 0, w: 5, h: 5 })).toBe(0.5);
  expect(sharePart(a, { x: 2, y: 0, w: 1, h: 1 })).toBe(0);
  expect(sharePart({ x: 0, y: 0, w: 0, h: 0 }, a)).toBe(0);
});
