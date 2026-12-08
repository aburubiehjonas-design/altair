/** Ma carte, modifier par message (v0.294) : lecture des rubriques et plats, retrait, ajout, renommage, prix, déplacement. */
import { describe, expect, it } from "vitest";
import { applyCardChat, readSections, type CardState } from "@/lib/carte/chat";
import { drawOps, emptyLayout } from "@/lib/carte/layout";
import type { CardItem } from "@/lib/carte/rules";

let n = 0;
const F = { serif: true, bold: false, italic: false };
const item = (text: string, x: number, y: number, size = 12, font = F, w?: number): CardItem =>
  ({ id: `p1-${n++}`, page: 1, x, y, w: w ?? text.length * size * 0.45, size, font, color: "#2b2416", bg: "#f6f1e4", text });
const price = (text: string, y: number) => ({ ...item(text, 0, y), x: 400 - text.length * 5.4, w: text.length * 5.4, align: "right" as const });

// Carte A5 (420 × 595 pt) : trois rubriques, une colonne.
const ITEMS: CardItem[] = [
  item("LA CARTE", 150, 50, 22, { ...F, bold: true }),
  item("ENTRÉES", 170, 90, 16, { ...F, bold: true }),
  item("Soupe à l'oignon gratinée", 40, 115), price("9,50 €", 115),
  item("Œufs mayonnaise", 40, 135), price("7,00 €", 135),
  item("Tartare de saumon", 40, 155), price("12,00 €", 155),
  item("PLATS", 180, 195, 16, { ...F, bold: true }),
  item("Entrecôte, frites maison", 40, 220), price("24,00 €", 220),
  item("Croque-monsieur, salade", 40, 240), price("12,50 €", 240),
  item("Fish et chips", 40, 260), price("18,00 €", 260),
  item("DESSERTS", 165, 330, 16, { ...F, bold: true }),
  item("Crème brûlée", 40, 355), price("8,00 €", 355),
  item("vanille de Madagascar", 40, 369, 9, { ...F, italic: true }),
  item("Mousse au chocolat", 40, 385), price("8,00 €", 385),
];
const PAGE = { 1: 595 };
const S0: CardState = { edits: {}, layout: emptyLayout() };
const say = (msg: string, st = S0) => applyCardChat(ITEMS, PAGE, st, msg);
const texts = (st: CardState) => readSections(ITEMS, st).map((s) => [s.title, s.dishes.map((d) => d.lines.map((l) => [l.text, ...l.prices.map((p) => p.text)].join(" | ")).join(" / "))]);

describe("lecture de la carte", () => {
  it("rubriques, plats, prix et description", () => {
    expect(texts(S0)).toEqual([
      ["LA CARTE", []],
      ["ENTRÉES", ["Soupe à l'oignon gratinée | 9,50 €", "Œufs mayonnaise | 7,00 €", "Tartare de saumon | 12,00 €"]],
      ["PLATS", ["Entrecôte, frites maison | 24,00 €", "Croque-monsieur, salade | 12,50 €", "Fish et chips | 18,00 €"]],
      ["DESSERTS", ["Crème brûlée | 8,00 € / vanille de Madagascar", "Mousse au chocolat | 8,00 €"]],
    ]);
  });
});

describe("consignes", () => {
  it("enlève un plat : nom et prix effacés, les plats du dessous remontent", () => {
    const r = say("Enlève le tartare de saumon");
    expect(r.replies[0]!.text).toBe("Retiré : Tartare de saumon (ENTRÉES, 12,00 €).");
    const ids = ITEMS.filter((i) => /Tartare|^12,00/.test(i.text)).map((i) => i.id);
    for (const id of ids) expect(r.state.edits[id]).toBe("");
    const r2 = say("supprime les oeufs mayonnaise");
    const tartare = ITEMS.find((i) => i.text === "Tartare de saumon")!;
    expect(r2.state.layout.moves[tartare.id]).toBe(-20);
    expect(r2.replies[0]!.text).toMatch(/remontent/);
  });

  it("enlève un plat avec sa description", () => {
    const r = say("retire la crème brûlée");
    const desc = ITEMS.find((i) => i.text.startsWith("vanille"))!;
    expect(r.state.edits[desc.id]).toBe("");
    const mousse = ITEMS.find((i) => i.text === "Mousse au chocolat")!;
    expect(r.state.layout.moves[mousse.id]).toBe(-30);
  });

  it("ajoute un plat en fin de rubrique, dans le style des autres, avec sa description", () => {
    const r = say("Ajoute burger du chef 18€ dans les plats, bœuf, cheddar affiné, oignons confits");
    expect(r.understood).toBe(true);
    expect(r.replies[0]!.text).toBe("Ajouté en fin de PLATS : Burger du chef, 18,00 €, avec sa description, dans la même police que les autres plats.");
    const [name, pr, desc] = r.state.layout.added;
    expect(name).toMatchObject({ text: "Burger du chef", x: 40, y: 280, size: 12 });
    expect(pr).toMatchObject({ text: "18,00 €", y: 280 });
    expect(pr!.x + pr!.w).toBeCloseTo(400);
    expect(desc).toMatchObject({ text: "bœuf, cheddar affiné, oignons confits", size: 9.6, font: { italic: true } });
    expect(texts(r.state)[2]![1]).toContain("Burger du chef | 18,00 € / bœuf, cheddar affiné, oignons confits");
  });

  it("ajout refusé quand la place manque (rubrique suivante juste dessous)", () => {
    let st = S0;
    for (const p of ["a", "b"]) st = say(`Ajoute plat ${p} 10 € dans les plats`, st).state;
    const r = say("Ajoute plat c 10 € dans les plats, longue description", st);
    expect(r.replies[0]!.text).toMatch(/Plus assez de place sous « PLATS »/);
    expect(r.state.layout.added).toHaveLength(st.layout.added.length);
  });

  it("rubrique absente : propose les rubriques", () => {
    const r = say("ajoute frites 4 €");
    expect(r.replies[0]!.choices!.map((c) => c.label)).toEqual(["ENTRÉES", "PLATS", "DESSERTS"]);
    expect(say(r.replies[0]!.choices![1]!.message).state.layout.added[0]!.text).toBe("Frites");
  });

  it("prix d'un plat (même format) et hausse sur une rubrique, en une phrase", () => {
    const r = say("croque à 13,50 et +1 € sur les desserts");
    expect(r.replies.map((x) => x.text)).toEqual([
      "Croque-monsieur, salade : 12,50 € → 13,50 €.",
      "DESSERTS (2 prix) : Crème brûlée : 8,00 € → 9,00 € ; Mousse au chocolat : 8,00 € → 9,00 €.",
    ]);
  });

  it("« Fish et chips » n'est pas coupé en deux consignes", () => {
    expect(say("Fish et chips à 19").replies[0]!.text).toBe("Fish et chips : 18,00 € → 19,00 €.");
  });

  it("hausse en % sur toute la carte, arrondie aux 10 centimes au-dessus", () => {
    const r = say("+3 % sur tous les prix");
    expect(r.replies[0]!.text).toMatch(/^Toute la carte \(8 prix\) : Soupe à l'oignon gratinée : 9,50 € → 9,80 €/);
  });

  it("renomme un plat", () => {
    const r = say("Renomme œufs mayonnaise en Œufs mimosa");
    expect(r.replies[0]!.text).toBe("Œufs mayonnaise → Œufs mimosa.");
  });

  it("plusieurs plats correspondent ou aucun : propose des choix", () => {
    const r = say("enlève mousse");
    expect(r.replies[0]!.text).toMatch(/^Retiré : Mousse au chocolat/);
    const amb = say("enlève 00");
    expect(amb.state.edits).toEqual({});
    const near = say("change la salade à 10");
    expect(near.replies[0]!.text).toBe("Croque-monsieur, salade : 12,50 € → 10,00 €.");
    const none = say("enlève le homard");
    expect(none.replies[0]!.text).toMatch(/Je ne trouve pas « homard »/);
  });

  it("déplace un plat après un autre, en premier, ou dans une autre rubrique", () => {
    const r = say("Déplace fish et chips après entrecôte");
    const fish = ITEMS.find((i) => i.text === "Fish et chips")!, croque = ITEMS.find((i) => i.text.startsWith("Croque"))!;
    expect(r.state.layout.moves[fish.id]).toBe(-20);
    expect(r.state.layout.moves[croque.id]).toBe(20);
    expect(texts(r.state)[2]![1]).toEqual(["Entrecôte, frites maison | 24,00 €", "Fish et chips | 18,00 €", "Croque-monsieur, salade | 12,50 €"]);
    expect(texts(say("mets la mousse au chocolat en premier").state)[3]![1]![0]).toBe("Mousse au chocolat | 8,00 €");
    const x = say("Déplace œufs mayonnaise dans les plats");
    expect(x.replies[0]!.text).toBe("Œufs mayonnaise passe de ENTRÉES à la fin de PLATS.");
    expect(texts(x.state)[2]![1]!.at(-1)).toBe("Œufs mayonnaise | 7,00 €");
  });

  it("phrase incomprise : rien ne change", () => {
    const r = say("fais quelque chose de joli");
    expect(r.understood).toBe(false);
    expect(r.state).toEqual(S0);
  });
});

describe("dessin", () => {
  it("masque l'ancien texte à sa place d'origine, écrit le texte déplacé ou ajouté à sa nouvelle place", () => {
    const st = say("Enlève œufs mayonnaise et ajoute frites 4 € dans les entrées").state;
    const ops = drawOps(ITEMS, st.edits, st.layout);
    const tartare = ITEMS.find((i) => i.text === "Tartare de saumon")!;
    expect(ops.texts.find((t) => t.id === tartare.id)).toMatchObject({ y: 135, state: "moved" });
    expect(ops.texts.find((t) => t.text === "Frites")).toMatchObject({ state: "added", y: 155 });
    expect(ops.masks.length).toBe(4); // œufs + prix (effacés), tartare + prix (déplacés)
    expect(ops.texts.some((t) => t.text === "Œufs mayonnaise")).toBe(false);
  });
});
