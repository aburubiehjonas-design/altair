/** Export des mercuriales : ce que contient le tableau, et où il s'écrit sur le papier. Données fictives (tour 161). */
import { describe, expect, it } from "vitest";
import { D } from "@/lib/finance";
import {
  buildMercurialeExport,
  parseExportRequest,
  pdfEuros,
  priceCell,
  renderExportPdf,
  type ExportOfferRow,
  type ExportTable,
} from "@/lib/purchasing/mercuriale-export";
import { chevauchements, horsMarges, lirePlaces, type Mot } from "../aides/pdf-mots";

const A = "11111111-1111-1111-1111-111111111111",
  B = "22222222-2222-2222-2222-222222222222";
let n = 0;
const offre = (
  itemId: string,
  supplierId: string,
  supplierName: string,
  family: string | null,
  normalized: string | null,
  over: Partial<ExportOfferRow["offer"]> = {},
  vatRate: string | null = null,
): ExportOfferRow => ({
  offer: {
    id: `o${n++}`,
    itemId,
    supplierId,
    supplierRef: null,
    label: null,
    priceHt: "10.000000",
    contentQuantity: "2.5000",
    contentUnit: "kg",
    priceDate: "2026-12-01",
    hiddenAt: null,
    ...over,
  },
  supplierName,
  itemName: `Produit ${itemId}`,
  family,
  vatRate,
  base: { unit: "kg", label: "par kg" },
  normalized: normalized ? new D(normalized) : null,
});
const CTX = { today: "2026-12-28", establishment: "Brasserie Fictive" };

describe("contenu du tableau", () => {
  it("toutes les références : rangées par fournisseur, catégorie, produit, chaque colonne à sa place", () => {
    const t = buildMercurialeExport(
      [
        offre("Z", B, "Berton", "Épicerie", "4"),
        offre("A", B, "Berton", " ", null, { hiddenAt: new Date(), priceHt: "0", priceDate: null }),
        offre("C", A, "Âtre", "Crèmerie", "4.123456", { supplierRef: "R1", label: "Beurre doux" }, "0.0550"),
        offre("B", B, "Berton", "Épicerie", "4", {}, "0.1000"),
      ],
      { scope: "tout", detail: "references" },
      CTX,
    )!;
    expect([t.title, t.subtitle, t.fileBase]).toEqual([
      "Toutes les mercuriales",
      "Brasserie Fictive · 28/12/2026",
      "mercuriale-tout-2026-12-28",
    ]);
    expect(t.widths).toHaveLength(t.head.length);
    expect(t.rows).toEqual([
      [
        "Âtre",
        "R1",
        "Beurre doux",
        "Produit C",
        "Crèmerie",
        "10",
        "2,5",
        "kg",
        "5,5 %",
        "4,1235",
        "kg",
        "01/12/2026",
        "oui",
      ],
      [
        "Berton",
        null,
        "Produit A",
        "Produit A",
        "Autres",
        "Donnée manquante",
        "2,5",
        "kg",
        null,
        "Donnée manquante",
        "kg",
        null,
        "masqué",
      ],
      ["Berton", null, "Produit B", "Produit B", "Épicerie", "10", "2,5", "kg", "10 %", "4", "kg", "01/12/2026", "oui"],
      ["Berton", null, "Produit Z", "Produit Z", "Épicerie", "10", "2,5", "kg", null, "4", "kg", "01/12/2026", "oui"],
    ]);
  });

  it("un fournisseur : sans sa colonne, titre, largeurs et nom de fichier au sien", () => {
    const t = buildMercurialeExport(
      [offre("A", A, "L'Âtre & Fils", null, "4")],
      { scope: "fournisseur", supplierId: A, detail: "references", q: "produit" },
      CTX,
    )!;
    expect([t.title, t.fileBase]).toEqual(["Mercuriale L'Âtre & Fils", "mercuriale-l-atre-fils-2026-12-28"]);
    expect(t.subtitle).toBe("Brasserie Fictive · 28/12/2026 · recherche « produit »");
    expect(t.head[0]).toBe("Référence");
    expect([t.widths.length, t.widths[0], t.rows[0]!.length]).toEqual([12, 0.8, 12]);
  });

  it("meilleur prix : une offre masquée ou sans prix comparé passe après, les offres sont comptées", () => {
    const t = buildMercurialeExport(
      [
        offre("A", A, "Masqué", "Épicerie", "1", { hiddenAt: new Date() }),
        offre("A", A, "Sans prix", "Épicerie", null),
        offre("A", A, "Cher", "Épicerie", "9.5"),
        offre("A", B, "Bon", "Épicerie", "9.4", { supplierRef: "R9" }),
        offre("B", A, "Masqué", "Crèmerie", null, { hiddenAt: new Date() }),
      ],
      { scope: "famille", family: "Épicerie", detail: "produits" },
      CTX,
    )!;
    expect([t.title, t.fileBase]).toEqual([
      "Catégorie Épicerie · meilleur prix par produit",
      "meilleurs-prix-epicerie-2026-12-28",
    ]);
    expect(t.widths).toHaveLength(t.head.length);
    expect(t.rows).toEqual([["Produit A", "Épicerie", "9,4", "kg", "Bon", "R9", "10", "2,5", "kg", "01/12/2026", "4"]]);
  });

  it("demande : valeurs par défaut, textes coupés à 120 caractères, choix incomplet refusé", () => {
    const lire = (s: string) => parseExportRequest(new URLSearchParams(s));
    expect(lire("")).toEqual({
      scope: "tout",
      detail: "references",
      format: "xlsx",
      supplierId: null,
      family: null,
      q: null,
    });
    const long = "a".repeat(130);
    const r = lire(`quoi=famille&famille=${long}&q=${long}&detail=produits&format=pdf`)!;
    expect([r.family!.length, r.q!.length, r.detail, r.format]).toEqual([120, 120, "produits", "pdf"]);
    for (const refus of [
      "quoi=famille",
      "quoi=fournisseur",
      "quoi=fournisseur&fournisseur=abc",
      `quoi=fournisseur&fournisseur=${A}x`,
      "detail=x",
      "format=doc",
    ])
      expect(lire(refus), refus).toBeNull();
    expect(lire(`quoi=fournisseur&fournisseur=${A}`)?.supplierId).toBe(A);
  });

  it("prix : zéro reste à confirmer, milliers séparés, deux décimales au moins", () => {
    expect([priceCell("0.0000"), priceCell("1.23456")]).toEqual(["Donnée manquante", "1,2346"]);
    expect(["12", "12,5", "1234567,1234", "999", "-1234"].map((v) => pdfEuros(v).replace(/\s/g, " "))).toEqual([
      "12,00 €",
      "12,50 €",
      "1 234 567,1234 €",
      "999,00 €",
      "-1 234,00 €",
    ]);
  });
});

describe("feuille imprimée", () => {
  const MARGE = 28;
  const table = (lignes: number, over: Partial<ExportTable> = {}): ExportTable => ({
    title: "Mercuriale Fictive",
    subtitle: "Brasserie · 28/12/2026",
    fileBase: "m",
    head: ["Fournisseur", "Produit", "Contenu", "Prix HT"],
    widths: [1, 2, 1, 1],
    money: ["Prix HT"],
    rows: Array.from({ length: lignes }, (_, i) => [`F${i + 1}`, `Article ${i + 1}`, String(i + 1), `${1000 + i},5`]),
    ...over,
  });
  const lire = async (t: ExportTable) => lirePlaces(await renderExportPdf(t));
  const un = (mots: Mot[], texte: string) => mots.find((m) => m.texte.replace(/\s/g, " ") === texte)!;

  it("textes à gauche et montants à droite, alignés sous leur titre ; pied de page numéroté", async () => {
    const f = await lire(table(2));
    const m = f.mots;
    expect(un(m, "F1").x).toBeCloseTo(un(m, "FOURNISSEUR").x, 1);
    expect(un(m, "Article 1").x).toBeCloseTo(un(m, "PRODUIT").x, 1);
    expect(un(m, "2").fin).toBeCloseTo(un(m, "CONTENU").fin, 1);
    expect(un(m, "1 001,50 €").fin).toBeCloseTo(un(m, "PRIX HT").fin, 1);
    // Page de 841,89 moins deux marges = 785,89, partagée en cinq parts : la 2e colonne commence à une part.
    expect(un(m, "PRODUIT").x).toBeCloseTo(MARGE + 785.89 / 5 + 4, 1);
    expect(un(m, "PRIX HT").fin).toBeCloseTo(841.89 - MARGE - 4, 1);
    expect(un(m, "F1").y - un(m, "F2").y).toBeCloseTo(15, 1);
    expect(un(m, "1 / 1").fin).toBeCloseTo(841.89 - MARGE, 1);
    expect(un(m, "2 lignes · prix HT · exporté via ALTAIR").x).toBeCloseTo(MARGE, 1);
    expect(un((await lire(table(1, { footer: "note" }))).mots, "1 ligne · note")).toBeDefined();
    expect(chevauchements(m)).toEqual([]);
    expect(horsMarges({ ...f, mots: m.filter((x) => x.y > 20) }, MARGE)).toEqual([]);
  });

  it("trente lignes sur la première page, trente-deux ensuite, titres répétés, bas de page libre", async () => {
    // Première ligne à 595,28 − 54 − 3 − 22 − 20 = 496,28, dernière au plus bas à 48 : (496,28 − 48) ÷ 15 = 29,9 → 30.
    // Pages suivantes, en-tête de 30 au lieu de 54 : (520,28 − 48) ÷ 15 = 31,5 → 32.
    const f = await lire(table(64));
    const parPage = [1, 2, 3].map((p) => f.mots.filter((m) => m.page === p && /^F\d+$/.test(m.texte)).length);
    expect(parPage).toEqual([30, 32, 2]);
    for (const t of ["Mercuriale Fictive", "FOURNISSEUR", "ALTAIR"])
      expect(f.mots.filter((m) => m.texte === t).map((m) => m.page)).toEqual([1, 2, 3]);
    expect(f.mots.filter((m) => / \/ 3$/.test(m.texte)).map((m) => m.texte)).toEqual(["1 / 3", "2 / 3", "3 / 3"]);
    expect(Math.min(...f.mots.filter((m) => m.y > 20).map((m) => m.y))).toBeGreaterThanOrEqual(48);
    expect(chevauchements(f.mots)).toEqual([]);
  });

  it("nom très long : six lignes au plus, la ligne suivante descend d'autant", async () => {
    const rows = [
      ["F1", "mot ".repeat(200).trim(), "1", "2"],
      ["F2", "court", "1", "2"],
    ];
    const f = await lire(table(0, { rows }));
    const colonne = un(f.mots, "PRODUIT").x;
    const lignes = f.mots.filter((m) => Math.abs(m.x - colonne) < 0.5 && m.texte.startsWith("mot"));
    expect(lignes).toHaveLength(6);
    expect(un(f.mots, "F1").y - un(f.mots, "F2").y).toBeCloseTo(15 + 5 * 9, 1);
    expect(chevauchements(f.mots)).toEqual([]);
  });

  it("note écrite en entier sous le tableau, à la ligne au besoin et sur une page de plus s'il le faut", async () => {
    const note = Array.from({ length: 60 }, (_, i) => `remarque${i + 1}`).join(" ");
    const f = await lire(table(29, { note }));
    const lignes = f.mots.filter((m) => m.texte.includes("remarque"));
    expect(lignes.map((m) => m.texte.trim()).join(" ")).toBe(note);
    expect(new Set(lignes.map((m) => m.page))).toEqual(new Set([1, 2]));
    expect(Math.min(...lignes.map((m) => m.y))).toBeGreaterThanOrEqual(42);
    expect(chevauchements(f.mots)).toEqual([]);
    expect(horsMarges({ ...f, mots: f.mots.filter((x) => x.y > 20) }, MARGE)).toEqual([]);
  });

  it("aucune ligne : dit clairement, jamais une feuille vide", async () => {
    const f = await lire(table(0));
    expect(un(f.mots, "Aucune ligne ne correspond à ce choix.")).toBeDefined();
    expect(un(f.mots, "0 ligne · prix HT · exporté via ALTAIR")).toBeDefined();
  });
});
