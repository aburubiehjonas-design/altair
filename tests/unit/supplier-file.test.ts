import { describe, expect, it } from "vitest";
import {
  articlesFromProducts,
  articlesFromReferences,
  categoryOfFamily,
  parseFranco,
  parseOrderRule,
  readCatalogueFiles,
  suppliersFromPlanning,
  readEquivalence,
  readPackaging,
  splitFamily,
  suppliersFromTable,
} from "@/lib/imports/supplier-file";
import { iconCandidates, isPublicHost, siteDomainFromEmails } from "@/lib/purchasing/supplier-logo-fetch";
import { orderMailboxes, supplierSchema } from "@/lib/services/purchasing/purchases-fournisseurs";
import { extractText, getDocumentProxy } from "../aides/texte-pdf";
import { euros, qty, renderOrderPdf, unitEuros } from "@/lib/purchasing/order-pdf";

describe("Import fournisseurs : lecture", () => {
  it("famille « Famille - Nom » et catégorie d'achat", () => {
    expect(splitFamily("Fruits & Légumes - Primeur Exemple")).toEqual({
      family: "Fruits & Légumes",
      name: "Primeur Exemple",
    });
    expect(splitFamily("Grossiste")).toEqual({ family: null, name: "Grossiste" });
    expect(
      ["Vins & Champagne", "Thé & Café", "Hygiène & Consommable", "Petit matériel", "BOF"].map(categoryOfFamily),
    ).toEqual(["beverage", "beverage", "cleaning_maintenance", "other", "food"]);
  });

  it("conditionnements : unité, contenu converti en kg ou L, bouteilles comptées", () => {
    const r = (l: string, eq: string | null = null) => {
      const p = readPackaging(l, eq, "x");
      return [p.unit, p.packLabel, p.packSize];
    };
    expect(r("Kg")).toEqual(["kg", null, null]);
    expect(r("1 kg")).toEqual(["kg", null, null]);
    expect(r("Bocal x1,7kg")).toEqual(["kg", "Bocal", "1.7000"]);
    expect(r("Boite 800g")).toEqual(["kg", "Boite", "0.8000"]);
    expect(r("Colis x6l")).toEqual(["L", "Colis", "6.0000"]);
    expect(r("Bouteille 70cl")).toEqual(["bouteille", null, null]);
    expect(r("Piece X1")).toEqual(["pièce", null, null]);
    expect(r("Boite X 40 sacs", "40")).toEqual(["pièce", "Boite", "40.0000"]);
    expect(r("Colis", "24")).toEqual(["pièce", "Colis", "24.0000"]);
    expect(r("Sachet", "0.5")).toEqual(["pièce", null, null]);
  });

  it("simple tableau : colonnes reconnues, plusieurs e-mails", () => {
    const s = suppliersFromTable([
      ["Fournisseur", "E-mail des commandes", "SIRET", "Minimum de commande"],
      ["Boisson - Cave", "a@cave.example; b@cave.example", "123 456 789 00012", "150"],
    ]);
    expect(s[0]).toMatchObject({
      name: "Cave",
      orderEmails: ["a@cave.example", "b@cave.example"],
      siret: "12345678900012",
      minOrderHt: "150.00",
    });
  });
});

describe("E-mails des commandes", () => {
  it("une à cinq adresses, sinon l'e-mail de la fiche", () => {
    expect(supplierSchema.parse({ name: "Cave", orderEmail: "A@cave.example ; b@cave.example" }).orderEmail).toBe(
      "a@cave.example, b@cave.example",
    );
    expect(supplierSchema.safeParse({ name: "Cave", orderEmail: "pas-une-adresse" }).success).toBe(false);
    expect(orderMailboxes({ orderEmail: "a@x.example, b@x.example", email: "c@x.example" })).toEqual([
      "a@x.example",
      "b@x.example",
    ]);
    expect(orderMailboxes({ orderEmail: null, email: "C@x.example" })).toEqual(["c@x.example"]);
  });
});

describe("Logo du fournisseur", () => {
  it("domaine du site d'après les e-mails, hors messageries grand public", () => {
    expect(siteDomainFromEmails(["a@gmail.com", "commandes@cave.example", "b@cave.example"])).toBe("cave.example");
    expect(siteDomainFromEmails(["a@orange.fr"])).toBeNull();
  });
  it("icônes PNG de la page, la plus grande d'abord, jamais SVG ni ICO ni http", () => {
    const html =
      '<link rel="icon" href="/favicon.ico"><link rel="icon" type="image/png" sizes="32x32" href="/f32.png"><link rel="apple-touch-icon" sizes="180x180" href="https://cdn.example/a.png"><link rel="icon" href="http://x.example/i.png"><link rel="icon" href="/logo.svg">';
    expect(iconCandidates(html, "https://www.cave.example/")).toEqual([
      "https://cdn.example/a.png",
      "https://www.cave.example/f32.png",
    ]);
  });
  it("image de partage (og:image) essayée après les icônes, jamais en SVG (v0.229)", () => {
    const html =
      '<head><meta property="og:image" content="/logo-partage.jpg"><meta property="og:image" content="/x.svg"><link rel="icon" sizes="32x32" href="/f32.png"></head>';
    expect(iconCandidates(html, "https://www.cave.example/")).toEqual([
      "https://www.cave.example/f32.png",
      "https://www.cave.example/logo-partage.jpg",
    ]);
  });
  it("refuse les adresses internes", async () => {
    expect(await isPublicHost("localhost")).toBe(false);
    expect(await isPublicHost("10.0.0.1")).toBe(false);
    expect(await isPublicHost("x.example", async () => ["192.168.1.2"])).toBe(false);
    expect(await isPublicHost("x.example", async () => ["93.184.216.34"])).toBe(true);
  });
});

describe("Bon de commande PDF", () => {
  it("montants à la française et document PDF", async () => {
    expect([euros("1234.5"), unitEuros("0.49"), unitEuros("0.4567"), qty("2.5000")]).toEqual([
      "1 234,50 €",
      "0,49 €",
      "0,4567 €",
      "2,5",
    ]);
    const pdf = await renderOrderPdf({
      number: "BC-2026-0001",
      orderedOn: "2026-12-05",
      deliveryOn: "2026-12-08",
      supplier: { name: "Primeur", lines: ["France"] },
      delivery: { name: "Restaurant", lines: [] },
      billing: { name: "Société Exemple SAS", lines: ["SIREN 123456789"] },
      customerRef: "C42",
      lines: [
        {
          name: "Tomate",
          ref: "T1",
          quantity: "3",
          packaging: null,
          billedQuantity: "3",
          billedUnit: "kg",
          unitPriceHt: "2.4",
          lineHt: "7.2",
        },
        {
          name: "Steak haché",
          ref: null,
          quantity: "2",
          packaging: "Colis de 20 pièce",
          billedQuantity: "40",
          billedUnit: "pièce",
          unitPriceHt: "0.5",
          lineHt: "20",
        },
      ],
      linesHt: "27.2",
      deliveryFeeHt: "5",
      totalHt: "32.2",
      comment: "Sonner à l'arrière",
      issuer: "Restaurant",
    });
    expect(Buffer.from(pdf).subarray(0, 5).toString()).toBe("%PDF-");
  });

  it("bon de commande : nom du produit et consigne de livraison imprimés en entier (C03-215)", async () => {
    const name = "Huile d'olive vierge extra biologique des Pouilles première pression bidon de 5 litres";
    const comment = `${"Livrer par la cour arrière, sonner deux fois au portail vert. ".repeat(6)}Code du portail : 4821B.\n${"ligne\n".repeat(14)}Fin de consigne.`;
    const party = { name: "Restaurant", lines: [] };
    const pdf = await renderOrderPdf({
      number: "BC-2026-0002",
      orderedOn: "2026-12-05",
      deliveryOn: "2026-12-08",
      supplier: party,
      delivery: party,
      billing: party,
      lines: Array.from({ length: 30 }, () => ({
        name,
        ref: "HO5",
        quantity: "3",
        packaging: null,
        billedQuantity: "3",
        billedUnit: "pièce",
        unitPriceHt: "42",
        lineHt: "126",
      })),
      linesHt: "3780",
      deliveryFeeHt: null,
      totalHt: "3780",
      comment,
      issuer: "Restaurant",
    });
    const { text } = await extractText(await getDocumentProxy(new Uint8Array(pdf)), { mergePages: true });
    const flat = text.replace(/\s+/g, " ");
    expect(flat.split("bidon de 5 litres").length - 1).toBe(30);
    expect(flat).toContain("4821B");
    expect(flat).toContain("Fin de consigne.");
  });
});

describe("Exports « produits » et « références » : prix à l'unité de base + colis (v0.225)", () => {
  it("équivalence « 1 X = q u » et conditionnement commandé", () => {
    expect(readEquivalence("1 pièce = 2,8 kg", "Colis", "1")).toEqual({
      unit: "kg",
      packLabel: "Colis",
      packSize: "2.8000",
    });
    expect(readEquivalence("1 pièce = 40 piece", "Colis x40pcs", "1")).toEqual({
      unit: "pièce",
      packLabel: "Colis x40pcs",
      packSize: "40.0000",
    });
    expect(readEquivalence("1 kg = 16,667 piece", "Colis", "1,2")).toEqual({
      unit: "pièce",
      packLabel: "Colis",
      packSize: "20.0000",
    });
    expect(readEquivalence("1 kg = 1 kg", "Pièce", "0,3")).toEqual({
      unit: "kg",
      packLabel: "Pièce",
      packSize: "0.3000",
    });
    expect(readEquivalence("1 kg = 1 kg", "Identique", "")).toEqual({ unit: "kg", packLabel: null, packSize: null });
    expect(readEquivalence("1 Bouteille = 1 × 75 cl", "Caisse", "6")).toEqual({
      unit: "bouteille",
      packLabel: "Caisse",
      packSize: "6.0000",
    });
    expect(readEquivalence("1 Canette = 1 × 33 cl", "Identique", "")).toEqual({
      unit: "pièce",
      packLabel: null,
      packSize: null,
    });
    expect(readEquivalence("1 Bouteille = 2 L", "Identique", "")).toEqual({
      unit: "L",
      packLabel: "Bouteille",
      packSize: "2.0000",
    });
    expect(readEquivalence("1 pièce = 1 piece", "Kiwi", "1")).toEqual({
      unit: "pièce",
      packLabel: null,
      packSize: null,
    });
    expect(readEquivalence("Colis x6", "", "")).toBeNull();
  });

  it("références : produit associé, code, prix à l'unité de base, colis du fournisseur ; lignes inactives ignorées", () => {
    const a = articlesFromReferences([
      [
        "Référence fournisseur",
        "Prix HT",
        "Fournisseur",
        "Conditionnement",
        "Statut",
        "Établissements",
        "Produit associé",
        "Unité facturée",
        "Conditionnement commandé",
        "Unités par conditionnement",
        "Code article",
      ],
      [
        "111 · Steak exemple x40",
        "1,6",
        "Grossiste - Exemple",
        "1 pièce = 40 piece",
        "Actif",
        "Resto",
        "Steak exemple",
        "pièce",
        "Colis x40pcs",
        "1",
        "111",
      ],
      [
        "Vin exemple 75 cl",
        "12",
        "Cave Exemple",
        "1 Bouteille = 1 × 75 cl",
        "Actif",
        "Resto",
        "Vin exemple",
        "Bouteille",
        "Caisse",
        "6",
        "",
      ],
      ["Ancien", "1", "Cave Exemple", "1 kg = 1 kg", "Inactif", "Resto", "Ancien", "kg", "Identique", "", ""],
    ]);
    expect(a.map((x) => [x.name, x.ref, x.unit, x.unitPriceHt, x.packLabel, x.packSize, x.packPriceHt])).toEqual([
      ["Steak exemple", "111", "pièce", "1.600000", "Colis x40pcs", "40.0000", "64.000000"],
      ["Vin exemple", null, "bouteille", "12.000000", "Caisse", "6.0000", "72.000000"],
    ]);
  });

  it("produits : « Colis · 2,80 kg », vins à la bouteille, famille ramenée à ALTAIR", () => {
    const a = articlesFromProducts([
      ["Produit", "Prix HT", "Fournisseur", "Établissements", "Famille", "Conditionnement"],
      ["Carpaccio exemple", "9,96", "Surgelé - Exemple", "Tous", "Viandes & volailles", "Colis · 2,80 kg"],
      ["Rouge exemple", "24,3", "Cave Exemple", "Tous", "Vins & effervescents", "Bouteille · 0,75 L"],
      ["Jaune d'œuf exemple", "6,1", "Grossiste - Exemple", "Tous", "Crèmerie & fromages", "Bouteille · 2 L"],
      ["Côte exemple", "37,54", "Cave Exemple", "Tous", "Vins & effervescents", "Caisse · 6 bouteille"],
      ["Kilo exemple", "11,31", "Grossiste - Exemple", "Tous", "Viandes & volailles", "Kg · 1 kg"],
    ]);
    expect(a.map((x) => [x.name, x.unit, x.packLabel, x.packSize, x.packPriceHt, x.family])).toEqual([
      ["Carpaccio exemple", "kg", "Colis", "2.8000", "27.888000", "Viandes et volailles"],
      ["Rouge exemple", "bouteille", null, null, null, "Vins et effervescents"],
      ["Jaune d'œuf exemple", "L", "Bouteille", "2.0000", "12.200000", "Crèmerie et fromages"],
      ["Côte exemple", "bouteille", "Caisse", "6.0000", "225.240000", "Vins et effervescents"],
      ["Kilo exemple", "kg", null, null, null, "Viandes et volailles"],
    ]);
  });
});

describe("Planning fournisseurs (v0.225)", () => {
  it("règle « A/B · 21 h », franco et jours de livraison", () => {
    expect(parseOrderRule("A/B · 21 h")).toEqual({ leadTimeDays: 1, orderCutoff: "21:00" });
    expect(parseOrderRule("A/A · 1 h")).toEqual({ leadTimeDays: 0, orderCutoff: "01:00" });
    expect(parseOrderRule("A/D · 12 h")).toEqual({ leadTimeDays: 3, orderCutoff: "12:00" });
    expect(parseOrderRule("A/B · 23 h 45")).toEqual({ leadTimeDays: 1, orderCutoff: "23:45" });
    expect(parseOrderRule("A/B 9h30")).toEqual({ leadTimeDays: 1, orderCutoff: "09:30" });
    expect(parseFranco("150,00 € HT")).toEqual({ minOrderHt: "150.00", text: null });
    expect(parseFranco("1 200,00 € HT · 10 boîtes")).toEqual({ minOrderHt: "1200.00", text: "10 boîtes" });
    expect(parseFranco("Sans franco")).toEqual({ minOrderHt: null, text: null });
    expect(parseFranco("—")).toEqual({ minOrderHt: null, text: null });
    expect(parseFranco("30 kg")).toEqual({ minOrderHt: null, text: "30 kg" });
    const rows = suppliersFromPlanning([
      ["Planning fournisseurs"],
      [
        "Groupe",
        "Fournisseur",
        "Commande",
        "Franco",
        "Cas particulier",
        "Lun",
        "Mar",
        "Mer",
        "Jeu",
        "Ven",
        "Sam",
        "Dim",
      ],
      [
        "Cuisine",
        "Poissons - Marée Exemple",
        "A/B · 23 h",
        "80,00 € HT",
        "Commande le samedi pour le mardi",
        "",
        "LIV",
        "LIV",
        "LIV",
        "LIV",
        "LIV",
        "",
      ],
      [
        "Divers",
        "Hygiène & Consommable - Net Exemple",
        "A/C · 11 h 30",
        "2 cartons",
        "",
        "LIV",
        "",
        "",
        "",
        "LIV",
        "",
        "",
      ],
      ["Boisson", "Cave Exemple", "A/D · 12 h", "Sans franco", "", "X", "X", "X", "X", "X", "", ""],
    ]);
    expect(rows.map((r) => [r.name, r.family, r.defaultCategory, r.minOrderHt, r.planning])).toEqual([
      [
        "Marée Exemple",
        "Poissons",
        "food",
        "80.00",
        {
          leadTimeDays: 1,
          orderCutoff: "23:00",
          deliveryDays: [2, 3, 4, 5, 6],
          minOrderHt: "80.00",
          orderNote: "Commande le samedi pour le mardi",
        },
      ],
      [
        "Net Exemple",
        "Hygiène & Consommable",
        "cleaning_maintenance",
        null,
        {
          leadTimeDays: 2,
          orderCutoff: "11:30",
          deliveryDays: [1, 5],
          minOrderHt: null,
          orderNote: "Franco : 2 cartons",
        },
      ],
      [
        "Cave Exemple",
        null,
        "beverage",
        null,
        { leadTimeDays: 3, orderCutoff: "12:00", deliveryDays: [1, 2, 3, 4, 5], minOrderHt: null, orderNote: null },
      ],
    ]);
  });
  it("le planning se rattache au fournisseur de l'export de même nom et l'emporte sur son franco", () => {
    const enc = (rows: string[][]) => new TextEncoder().encode(rows.map((r) => r.join(";")).join("\n"));
    const f = readCatalogueFiles([
      {
        name: "fournisseurs.csv",
        bytes: enc([
          ["Fournisseur", "E-mail", "Minimum de commande"],
          ["Vins - Cave Exemple", "cave@exemple.fr", "590"],
        ]),
      },
      {
        name: "planning.csv",
        bytes: enc([
          ["Fournisseur", "Commande", "Franco", "Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"],
          ["Vins - Cave Exemple", "A/F · 12 h", "Sans franco", "LIV", "", "", "", "LIV", "", ""],
        ]),
      },
    ]);
    expect(f.suppliers).toHaveLength(1);
    expect([
      f.suppliers[0]!.minOrderHt,
      f.suppliers[0]!.planning?.leadTimeDays,
      f.suppliers[0]!.planning?.deliveryDays,
    ]).toEqual([null, 5, [1, 5]]);
  });
});
