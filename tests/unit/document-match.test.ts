import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { compareLine, labelSimilarity, lineMatcher, matchDocument, type ExpectedLine } from "@/lib/finance";
import { parseDeliveryNote } from "@/lib/ai/provider";
import { embeddedLines, mapLines } from "@/lib/pennylane/client";

const e = (name: string, quantity: string, price: string, extra: Partial<ExpectedLine> = {}): ExpectedLine => ({
  lineId: name,
  itemId: name,
  name,
  unit: "kg",
  quantity,
  unitPriceHt: price,
  ...extra,
});

describe("Rapprochement document ↔ commande", () => {
  it("ressemblance des libellés : accents, casse, mots de conditionnement ignorés", () => {
    expect(labelSimilarity("Beurre doux", "BEURRE DOUX")).toBe(1);
    expect(labelSimilarity("Crème fraîche", "CREME FRAICHE EPAISSE 30% 5L")).toBeGreaterThan(0.6);
    expect(labelSimilarity("Beurre doux", "Farine T55")).toBe(0);
  });

  it("montant arrondi par le fournisseur : pas de faux écart ; petit prix : la hausse est vue (C03-135)", () => {
    const line = (q: string, price: string, lineHt: string) =>
      compareLine(e("Gobelet", q, price, { unit: "pièce" }), { label: "Gobelet", quantity: q, unit: "pièce", lineHt });
    expect(line("3", "1.335", "4.00").gaps).toEqual([]);
    expect(line("5000", "0.021", "105.00").gaps).toEqual([]);
    const up = line("5000", "0.021", "120.00");
    expect([up.gaps, up.priceGap!.toString(), up.impactHt!.toFixed()]).toEqual([["prix"], "0.003", "15.00"]);
    expect(line("10", "0.021", "0.24").gaps).toEqual([]); // 3 centimes sur la ligne : rien à réclamer
  });

  it("commandé sans prix (0 €) : à vérifier, le montant facturé n'est pas un écart (C03-290)", () => {
    const doc = (unitPriceHt: string) => ({ label: "Farine", quantity: "10", unit: "kg", unitPriceHt });
    const l = compareLine(e("Farine", "10", "0"), doc("8"));
    expect([l.gaps, l.priceGap, l.impactHt, l.note]).toEqual([["a_verifier"], null, null, "commandé sans prix"]);
    expect(compareLine(e("Farine", "10", "0"), doc("0")).gaps).toEqual([]);
    expect(compareLine(e("Farine", "10", "7"), doc("8")).impactHt!.toFixed()).toBe("10.00");
  });

  it("quantité exacte et prix au centime, conversion d'unités et de colis", () => {
    expect(
      compareLine(e("Farine", "25", "1.20"), { label: "Farine", quantity: "25000", unit: "g", lineHt: "30.00" }).gaps,
    ).toEqual([]);
    expect(
      compareLine(e("Farine", "25", "1.20"), { label: "Farine", quantity: "25", unit: "kg", unitPriceHt: "1.2049" })
        .gaps,
    ).toEqual([]);
    expect(
      compareLine(e("Farine", "25", "1.20"), { label: "Farine", quantity: "25", unit: "kg", unitPriceHt: "1.21" }).gaps,
    ).toEqual(["prix"]);
    const colis = compareLine(e("Oeufs", "60", "0.25", { unit: "pièce", packSize: "30" }), {
      label: "Oeufs",
      quantity: "2",
      unit: "colis",
      lineHt: "15.00",
    });
    expect([colis.docQuantity!.toString(), colis.gaps]).toEqual(["60", []]);
    const odd = compareLine(e("Farine", "25", "1.20"), {
      label: "Farine",
      quantity: "1",
      unit: "sac",
      lineHt: "30.00",
    });
    expect(odd.gaps).toEqual(["a_verifier"]);
    expect(odd.note).toMatch(/non convertible/);
    expect(compareLine(e("Farine", "25", "1.20"), { label: "Farine", quantity: null }).gaps).toEqual(["a_verifier"]);
  });

  it("appariement par référence d'abord, puis par libellé ; manquant et en plus", () => {
    const m = matchDocument(
      [e("Beurre doux", "10", "8", { references: ["BD-82"] }), e("Lait entier", "12", "1")],
      [
        { label: "Produit laitier 82%", reference: "bd-82", quantity: "10", unit: "kg", lineHt: "80" },
        { label: "Sucre", quantity: "5", unit: "kg", lineHt: "6" },
      ],
    );
    expect(m.lines.map((l) => [l.expected?.name ?? l.doc?.label, l.gaps])).toEqual([
      ["Beurre doux", []],
      ["Lait entier", ["manquant"]],
      ["Sucre", ["en_plus"]],
    ]);
    expect(m.status).toBe("ecart");
    expect(m.impactHt.toFixed()).toBe("-6.00");
    expect(
      matchDocument([e("Farine", "1", "1")], [{ label: "Farine", quantity: "1", unit: "kg", lineHt: "1" }]).status,
    ).toBe("ok");
  });
});

describe("Choix de la facture d'une commande sans comparer chaque prix (C08-217)", () => {
  const produit = (i: number, name: string, references: string[] = []): ExpectedLine => ({
    lineId: `l${i}`,
    itemId: `i${i}`,
    name,
    unit: "kg",
    quantity: "2",
    unitPriceHt: "5",
    references,
  });
  const commande = [
    produit(1, "Beurre doux"),
    produit(2, "Filet de cabillaud"),
    produit(3, "Crème liquide 35 %", ["REF-9"]),
    produit(4, "Farine T55"),
  ];
  const ligne = (label: string, quantity: string | null = "2", reference: string | null = null) => ({
    label,
    quantity,
    reference,
    unit: "kg",
    unitPriceHt: "5",
    lineHt: "10",
  });
  const documents = {
    vide: [],
    identique: commande.map((e) => ligne(e.name)),
    "une ligne en plus": [ligne("BEURRE DOUX AOP 82% 1KG"), ligne("Palette consignée")],
    "même produit en deux lignes": [ligne("Beurre doux"), ligne("Beurre doux", "3")],
    "deux lignes dont une illisible": [ligne("Beurre doux"), ligne("Beurre doux", null)],
    "par référence": [ligne("Produit sans nom connu", "1", "ref 9")],
    "rien en commun": [ligne("Savon noir"), ligne("Éponges")],
  };
  it.each(Object.entries(documents))("compte comme le rapprochement complet : %s", (_, lignes) => {
    const complet = matchDocument(commande, lignes);
    expect(lineMatcher(commande)(lignes)).toEqual({
      matched: complet.lines.filter((l) => l.expected && l.doc).length,
      extra: complet.lines.filter((l) => !l.expected).length,
    });
  });
  it("ne compare aucun prix pour choisir : la comparaison complète ne sert qu'à la facture retenue", () => {
    const source = readFileSync("src/lib/services/purchasing/supplier-control-factures.ts", "utf8");
    const choix = source.slice(source.indexOf("candidates.toSorted("), source.indexOf("if (!chosen) return"));
    expect(choix).toContain("common(r.lines)");
    expect(choix).not.toContain("matchDocument(");
  });
});

describe("Lecture du bon et des lignes Pennylane", () => {
  it("bon de livraison : nombres en chaîne décimale, valeurs invalides à null, lignes sans libellé ignorées", () => {
    const n = parseDeliveryNote({
      fournisseur: " Primeurs ",
      numero: "BL-1",
      date: "30/11/2026",
      lignes: [
        { libelle: "Tomates", quantite: "12,5", unite: "kg", prix_unitaire_ht: "2,90 €", montant_ht: "abc" },
        { libelle: "", quantite: "1" },
        "x",
      ],
    });
    expect(n).toEqual({
      supplierName: "Primeurs",
      number: "BL-1",
      date: null,
      lines: [{ label: "Tomates", reference: null, quantity: "12.5", unit: "kg", unitPriceHt: "2.90", lineHt: null }],
    });
  });

  it("Pennylane : lignes incluses ou lues à part, champs tolérants", () => {
    expect(embeddedLines({ id: 1 })).toBeNull();
    expect(
      embeddedLines({
        invoice_lines: [{ label: "Saumon", quantity: "2", unit: "kg", unit_price: "20", amount_before_tax: "40" }],
      }),
    ).toEqual([
      {
        label: "Saumon",
        reference: null,
        quantity: "2.0000",
        unit: "kg",
        unitPriceHt: "20.0000",
        lineHt: "40.0000",
        vatRate: null,
      },
    ]);
    expect(
      mapLines([
        { product: { label: "Bar", reference: "B1" }, quantity: 3, raw_currency_unit_price: "9.5" },
        { quantity: "1" },
      ]),
    ).toHaveLength(1);
  });
});
