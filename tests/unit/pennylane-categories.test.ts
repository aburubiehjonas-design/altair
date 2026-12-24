import { describe, expect, it } from "vitest";
import { Money } from "@/lib/finance";
import {
  categoryKey,
  embeddedCategories,
  isUncategorized,
  parseCategoryLinks,
  pennylaneChargeLines,
  replacedByPennylane,
  splitByCategories,
  suggestTarget,
  supplierInvoiceHt,
} from "@/lib/pennylane/categories";

describe("Correspondance automatique par nom (FIN-PENNY-001)", () => {
  it("catégories Pennylane du Soleil d'Or (capture du 01/12/2026)", () => {
    const got = Object.fromEntries(
      [
        "Non catégorisé",
        "Comptable",
        "Beverage",
        "Amende",
        "Assurance",
        "Juridique",
        "Logiciels",
        "Loyers",
        "Energie",
        "Food",
        "Prestataire externe",
        "PTT",
        "Abonnement",
        "Maintenance",
        "Petit Matériel",
        "Consommable",
        "rh",
        "Marketing",
      ].map((l) => [l, suggestTarget(l)]),
    );
    expect(got).toEqual({
      "Non catégorisé": null,
      Comptable: "fees",
      Beverage: "beverage",
      Amende: "other",
      Assurance: "insurance",
      Juridique: "fees",
      Logiciels: "telecom_software",
      Loyers: "rent",
      Energie: "energy",
      Food: "food",
      "Prestataire externe": "fees",
      PTT: "telecom_software",
      Abonnement: "telecom_software",
      Maintenance: "cleaning_maintenance",
      "Petit Matériel": "cleaning_maintenance",
      Consommable: "cleaning_maintenance",
      rh: "payroll",
      Marketing: "marketing",
    });
    // C19-093 : pluriels courants, et dépenses que le mot « vente », « caisse » ou « remboursement » faisait ignorer.
    const more = {
      Boissons: "beverage",
      Bières: "beverage",
      "Alcools et softs": "beverage",
      "Cafés et thés": "beverage",
      "Eaux minérales": "beverage",
      Eau: "energy",
      "Achats alimentaires et boissons": "food",
      Boulangerie: "food",
      Surgelés: "food",
      "Emballages vente à emporter": "cleaning_maintenance",
      "Entretiens et réparations": "cleaning_maintenance",
      "Caisse enregistreuse": "telecom_software",
      Téléphonie: "telecom_software",
      "Cotisation bancaire": "bank_fees",
      "Cotisations retraite": "payroll",
      "Remboursement de frais": "other",
      "Virements internes": "ignore",
      Emprunts: "ignore",
      "Encaissements CB": "ignore",
      "TheFork commissions": "platform_commissions",
    };
    expect(Object.fromEntries(Object.keys(more).map((l) => [l, suggestTarget(l)]))).toEqual(more);
    expect(suggestTarget("Ventes restaurant")).toBe("ignore");
    expect(suggestTarget("Truc inconnu")).toBeNull();
    expect(isUncategorized("Non  catégorisé")).toBe(true);
    expect(categoryKey("Énergie / Gaz")).toBe("energie gaz");
  });

  it("lecture tolérante des catégories (forme documentée v2)", () => {
    expect(
      parseCategoryLinks([
        { id: 1, label: "Food", weight: "0.7", category_group: { id: 9 } },
        { label: "sans id" },
        null,
      ]),
    ).toEqual([{ id: "1", label: "Food", weight: "0.7", groupId: "9" }]);
    expect(embeddedCategories({ categories: [{ id: 2, label: "Loyers", weight: "1" }] })).toEqual([
      { id: "2", label: "Loyers", weight: "1", groupId: null },
    ]);
    expect(embeddedCategories({})).toBeNull();
    expect(supplierInvoiceHt({ amount: "120.00", currency_amount_before_tax: "100.00" })).toBe("100.00");
    expect(supplierInvoiceHt({ amount: "120.00", tax: "20.00" })).toBe("100.00");
    expect(supplierInvoiceHt({ amount: "120.00" })).toBeNull(); // jamais le TTC à la place du HT
  });

  it("ventilation au prorata des poids, « Non catégorisé » à part", () => {
    const r = splitByCategories(
      Money.of("100.00"),
      parseCategoryLinks([
        { id: 1, label: "Food", weight: "0.7" },
        { id: 2, label: "Non catégorisé", weight: "0.3" },
      ]),
      new Map(),
    );
    expect(r.parts.map((p) => [p.target, p.amountHt.toFixed()])).toEqual([["food", "70.00"]]);
    expect(r.unsorted.map((u) => [u.reason, u.amountHt.toFixed()])).toEqual([["uncategorized", "30.00"]]);
    // Choix manuel prioritaire ; « à ranger » (null) n'est pas compté.
    const m = splitByCategories(
      Money.of("10.00"),
      parseCategoryLinks([{ id: 3, label: "Divers bar", weight: "1" }]),
      new Map([["divers bar", "beverage" as const]]),
    );
    expect(m.parts[0]!.target).toBe("beverage");
    expect(
      splitByCategories(
        Money.of("10.00"),
        parseCategoryLinks([{ id: 3, label: "Food", weight: "1" }]),
        new Map([["food", null]]),
      ).unsorted[0]!.reason,
    ).toBe("unmapped");
  });
});

describe("Charges du résultat (FIN-PENNY-002)", () => {
  const inv = (id: string, date: string, ht: string, cats: { label: string; weight?: string }[] | null) => ({
    id,
    establishmentId: "e1",
    date,
    number: id,
    thirdParty: "Fournisseur",
    raw: { currency_amount_before_tax: ht },
    categories: cats ? parseCategoryLinks(cats.map((c, i) => ({ id: i + 1, weight: "1", ...c }))) : null,
  });

  const doc = (invoiceId: string, date: string, supplier: string, number: string, totalHt: string) => ({
    invoiceId,
    establishmentId: "e1",
    date,
    supplier,
    number,
    totalHt,
  });

  it("loyer sur le mois, marchandises en achats datés, personnel non compté, même pièce qu'ALTAIR comptée une fois", () => {
    const r = pennylaneChargeLines({
      invoices: [
        inv("1", "2026-12-05", "2000.00", [{ label: "Loyers" }]),
        inv("2", "2026-12-03", "300.00", [{ label: "Food" }]),
        inv("3", "2026-12-03", "80.00", [{ label: "Beverage" }]),
        inv("4", "2026-12-04", "500.00", [{ label: "rh" }]),
        inv("5", "2026-12-04", "50.00", [{ label: "Non catégorisé" }]),
        inv("6", "2026-12-04", "40.00", null),
      ],
      mapping: new Map(),
      altairPurchases: [doc("a3", "2026-12-03", "Fournisseur", "3", "80.00")],
    });
    expect(r.lines.map((l) => [l.category, l.periodStart, l.periodEnd, l.amountHt])).toEqual([
      ["rent", "2026-12-01", "2026-12-31", "2000.00"],
    ]);
    expect(r.purchases.map((p) => [p.category, p.date, p.amountHt])).toEqual([["food", "2026-12-03", "300.00"]]);
    expect(r.skipped.map((s) => s.reason).sort()).toEqual([
      "altair_purchases",
      "no_category",
      "payroll",
      "uncategorized",
    ]);
    expect(r.skipped.find((s) => s.reason === "altair_purchases")!.matchedInvoiceId).toBe("a3");
  });

  it("FIN-001 : une facture ALTAIR n'écarte jamais les autres factures Pennylane du même poste", () => {
    const r = pennylaneChargeLines({
      invoices: [
        inv("F1", "2026-02-03", "3000.00", [{ label: "Food" }]),
        inv("F2", "2026-02-10", "3000.00", [{ label: "Food" }]),
        inv("F3", "2026-02-17", "3000.00", [{ label: "Food" }]),
      ],
      mapping: new Map(),
      altairPurchases: [doc("b1", "2026-02-12", "Boulangerie du coin", "BL-77", "50.00")],
    });
    expect(Money.sum(r.purchases.map((p) => Money.of(p.amountHt))).toFixed()).toBe("9000.00");
    expect(r.skipped).toEqual([]);
  });

  it("même pièce reconnue par numéro (fournisseur écrit autrement) ou par fournisseur + montant à 3 jours près", () => {
    const byNumber = pennylaneChargeLines({
      invoices: [
        {
          ...inv("x", "2026-03-02", "1200.00", [{ label: "Food" }]),
          number: "FA-2026-0042",
          thirdParty: "METRO France SAS",
        },
      ],
      mapping: new Map(),
      altairPurchases: [doc("m", "2026-03-02", "Metro", "fa 2026 0042", "1200.00")],
    });
    expect(byNumber.purchases).toEqual([]);
    const byAmount = pennylaneChargeLines({
      invoices: [
        { ...inv("y", "2026-03-05", "418.40", [{ label: "Food" }]), number: null, thirdParty: "Primeurs Martin" },
      ],
      mapping: new Map(),
      altairPurchases: [doc("p", "2026-03-03", "Primeurs Martin SARL", "", "418.40")],
    });
    expect(byAmount.purchases).toEqual([]);
    const other = pennylaneChargeLines({
      invoices: [
        { ...inv("z", "2026-03-20", "418.40", [{ label: "Food" }]), number: null, thirdParty: "Primeurs Martin" },
      ],
      mapping: new Map(),
      altairPurchases: [doc("p", "2026-03-03", "Primeurs Martin SARL", "", "418.40")],
    });
    expect(other.purchases).toHaveLength(1);
  });

  it("rapprochement une pour une, avoirs signés, quasi-jumelles « à confirmer »", () => {
    const food = [{ label: "Food" }];
    // Deux pièces Pennylane identiques, une seule facture ALTAIR : une seule écartée.
    const two = pennylaneChargeLines({
      invoices: [
        { ...inv("a", "2026-03-05", "250.00", food), number: null, thirdParty: "Cave Dupont" },
        { ...inv("b", "2026-03-06", "250.00", food), number: null, thirdParty: "Cave Dupont" },
      ],
      mapping: new Map(),
      altairPurchases: [doc("c", "2026-03-05", "Cave Dupont", "", "250.00")],
    });
    expect(two.skipped.map((x) => x.reason)).toEqual(["altair_purchases"]);
    expect(two.purchases).toHaveLength(1);
    // Un avoir Pennylane n'est jamais la jumelle d'une facture ALTAIR du même montant.
    const credit = pennylaneChargeLines({
      invoices: [{ ...inv("d", "2026-03-05", "-418.40", food), number: null, thirdParty: "Primeurs Martin" }],
      mapping: new Map(),
      altairPurchases: [doc("p", "2026-03-05", "Primeurs Martin", "", "418.40")],
    });
    expect(credit.skipped).toEqual([]);
    expect(credit.purchases.map((x) => x.amountHt)).toEqual(["-418.40"]);
    // Avoir reconnu par son drapeau (montant positif dans Pennylane) : il diminue le coût, jamais compté en positif (NEW-005).
    const flagged = pennylaneChargeLines({
      invoices: [
        {
          ...inv("f", "2026-03-05", "120.00", food),
          raw: { currency_amount_before_tax: "120.00", is_credit_note: true },
        },
        {
          ...inv("g", "2026-03-06", "300.00", [{ label: "Loyers" }]),
          raw: { currency_amount_before_tax: "300.00", document_type: "credit_note" },
        },
      ],
      mapping: new Map(),
      altairPurchases: [],
    });
    expect(flagged.purchases.map((x) => x.amountHt)).toEqual(["-120.00"]);
    expect(flagged.lines.map((x) => x.amountHt)).toEqual(["-300.00"]);
    // Quasi-jumelles : non comptées, signalées avec la facture ALTAIR concernée.
    const near = pennylaneChargeLines({
      invoices: [
        { ...inv("n1", "2026-03-05", "420.00", food), number: null, thirdParty: "Primeurs Martin" }, // montant à 1,60 € près, la veille
        { ...inv("n2", "2026-03-09", "999.00", food), number: "FA-77", thirdParty: "Autre nom" }, // même numéro, rien d'autre
        { ...inv("n3", "2026-03-20", "75.00", food), number: null, thirdParty: "Nom différent" },
      ], // même montant, 2 jours
      mapping: new Map(),
      altairPurchases: [
        doc("p", "2026-03-04", "Primeurs Martin", "", "418.40"),
        doc("m", "2026-03-01", "Metro", "FA-77", "10.00"),
        doc("q", "2026-03-18", "Boulanger", "", "75.00"),
      ],
    });
    // Critères resserrés (NEW-002) : un numéro seul (n2) ou un montant seul à 2 jours (n3) ne suffisent plus, ces pièces sont comptées.
    expect(near.skipped.map((x) => [x.recordId, x.reason, x.matchedInvoiceId])).toEqual([["n1", "to_confirm", "p"]]);
    expect(near.purchases.map((x) => x.invoiceId)).toEqual(["pennylane:n2:food", "pennylane:n3:food"]);
    // Même montant au centime la veille sous un autre nom : encore « à confirmer ». Une seule pièce par facture ALTAIR.
    const sameDay = pennylaneChargeLines({
      invoices: [
        { ...inv("s1", "2026-03-19", "75.00", food), number: null, thirdParty: "Nom différent" },
        { ...inv("s2", "2026-03-19", "75.00", food), number: null, thirdParty: "Autre encore" },
      ],
      mapping: new Map(),
      altairPurchases: [doc("q", "2026-03-18", "Boulanger", "", "75.00")],
    });
    expect(sameDay.skipped.map((x) => [x.recordId, x.reason])).toEqual([["s1", "to_confirm"]]);
    expect(sameDay.purchases.map((x) => x.invoiceId)).toEqual(["pennylane:s2:food"]);
  });

  it("sans pièce Pennylane : rien à compter ni à signaler, même avec des achats ALTAIR", () => {
    const doc = {
      invoiceId: "a1",
      establishmentId: "E1",
      number: "F-1",
      supplier: "Primeur",
      date: "2026-11-02",
      totalHt: "10.00",
    } as unknown as Parameters<typeof pennylaneChargeLines>[0]["altairPurchases"][number];
    expect(pennylaneChargeLines({ invoices: [], mapping: new Map(), altairPurchases: [doc] })).toEqual({
      lines: [],
      purchases: [],
      skipped: [],
    });
  });

  it("NEW-006 : relevé mensuel Pennylane qui récapitule des livraisons saisies dans ALTAIR : jamais compté deux fois", () => {
    const food = [{ label: "Food" }];
    const deliveries = [
      doc("d1", "2026-04-03", "Boucherie Lenoir", "BL-1", "410.00"),
      doc("d2", "2026-04-12", "Boucherie Lenoir", "BL-2", "395.50"),
      doc("d3", "2026-04-24", "Boucherie Lenoir", "BL-3", "420.00"),
    ];
    const exact = pennylaneChargeLines({
      invoices: [{ ...inv("r", "2026-04-30", "1225.50", food), number: "REL-04", thirdParty: "Boucherie Lenoir SARL" }],
      mapping: new Map(),
      altairPurchases: deliveries,
    });
    // Même une somme exacte n'exclut jamais d'office : « à confirmer », livraisons listées, pièce non comptée en attendant.
    expect(exact.skipped.map((x) => [x.reason, x.statementOf])).toEqual([["to_confirm", ["d1", "d2", "d3"]]]);
    expect(exact.purchases).toEqual([]);
    // Décision « même pièce » sur le relevé : toutes les livraisons couvertes sont consommées (aucune ne sert à une autre pièce).
    const same = pennylaneChargeLines({
      invoices: [
        { ...inv("r", "2026-04-30", "1225.50", food), number: "REL-04", thirdParty: "Boucherie Lenoir" },
        { ...inv("x", "2026-04-12", "395.50", food), number: null, thirdParty: "Boucherie Lenoir" },
      ],
      mapping: new Map(),
      altairPurchases: deliveries,
      decisions: new Map([
        ["r", { purchaseInvoiceId: "d1", decision: "same" as const, coveredInvoiceIds: ["d1", "d2", "d3"] }],
      ]),
    });
    expect(same.skipped.filter((x) => x.recordId === "r").map((x) => [x.reason, x.statementOf])).toEqual([
      ["altair_purchases", ["d1", "d2", "d3"]],
    ]);
    expect(same.purchases.map((x) => x.invoiceId)).toEqual(["pennylane:x:food"]);
    // Une livraison couverte supprimée d'ALTAIR : décision caduque, le relevé est « à confirmer » face aux livraisons restantes,
    // jamais compté en entier (805,50 € restants contre 1 225,50 € : hors tolérance, mais pas compté deux fois pour autant).
    const gone = pennylaneChargeLines({
      invoices: [{ ...inv("r", "2026-04-30", "1225.50", food), number: "REL-04", thirdParty: "Boucherie Lenoir" }],
      mapping: new Map(),
      altairPurchases: deliveries.slice(0, 2),
      decisions: new Map([
        ["r", { purchaseInvoiceId: "d1", decision: "same" as const, coveredInvoiceIds: ["d1", "d2", "d3"] }],
      ]),
    });
    expect(gone.skipped.map((x) => [x.reason, x.statementOf, x.staleDecision])).toEqual([
      ["to_confirm", ["d1", "d2"], true],
    ]);
    expect(gone.purchases).toEqual([]);
    // Toutes les livraisons supprimées : plus rien à compter deux fois, la pièce est comptée.
    const none = pennylaneChargeLines({
      invoices: [{ ...inv("r", "2026-04-30", "1225.50", food), number: "REL-04", thirdParty: "Boucherie Lenoir" }],
      mapping: new Map(),
      altairPurchases: [],
      decisions: new Map([
        ["r", { purchaseInvoiceId: "d1", decision: "same" as const, coveredInvoiceIds: ["d1", "d2", "d3"] }],
      ]),
    });
    expect(none.purchases.map((x) => x.amountHt)).toEqual(["1225.50"]);
    // Somme proche (une livraison manque dans ALTAIR) : « à confirmer », jamais comptée d'office.
    const close = pennylaneChargeLines({
      invoices: [{ ...inv("r", "2026-04-30", "1400.00", food), number: "REL-04", thirdParty: "Boucherie Lenoir" }],
      mapping: new Map(),
      altairPurchases: deliveries,
    });
    expect(close.skipped.map((x) => x.reason)).toEqual(["to_confirm"]);
    // Autre fournisseur, ou une seule livraison : la pièce Pennylane est comptée.
    const other = pennylaneChargeLines({
      invoices: [{ ...inv("r", "2026-04-30", "1225.50", food), number: "X-1", thirdParty: "Poissonnerie Bleue" }],
      mapping: new Map(),
      altairPurchases: deliveries,
    });
    expect(other.purchases).toHaveLength(1);
    // Décision « pièce distincte » : comptée malgré la ressemblance.
    const distinct = pennylaneChargeLines({
      invoices: [{ ...inv("r", "2026-04-30", "1225.50", food), number: "REL-04", thirdParty: "Boucherie Lenoir" }],
      mapping: new Map(),
      altairPurchases: deliveries,
      decisions: new Map([["r", { purchaseInvoiceId: "d1", decision: "distinct" as const }]]),
    });
    expect(distinct.purchases.map((x) => x.amountHt)).toEqual(["1225.50"]);
  });

  it("NEW-006 : relevés à cheval sur deux mois, bornés à la pièce précédente du fournisseur, traités dans l'ordre des dates", () => {
    const food = [{ label: "Food" }];
    const deliveries = [
      doc("a1", "2026-04-20", "Boucherie Lenoir", "", "300.00"),
      doc("a2", "2026-04-27", "Boucherie Lenoir", "", "200.00"),
      doc("b1", "2026-05-04", "Boucherie Lenoir", "", "250.00"),
      doc("b2", "2026-05-18", "Boucherie Lenoir", "", "350.00"),
    ];
    // Relevé de mai donné en premier : traité après celui d'avril, il ne reprend que les livraisons postérieures au 30/04.
    const r = pennylaneChargeLines({
      invoices: [
        { ...inv("mai", "2026-05-29", "600.00", food), number: "REL-05", thirdParty: "Boucherie Lenoir" },
        { ...inv("avr", "2026-04-30", "500.00", food), number: "REL-04", thirdParty: "Boucherie Lenoir" },
      ],
      mapping: new Map(),
      altairPurchases: deliveries,
    });
    expect(r.skipped.map((x) => [x.recordId, x.reason, x.statementOf])).toEqual([
      ["avr", "to_confirm", ["a1", "a2"]],
      ["mai", "to_confirm", ["b1", "b2"]],
    ]);
    // Un avoir du fournisseur en milieu de mois ne borne pas la fenêtre : seul un relevé reconnu ou tranché le fait.
    const apr = [
      doc("c1", "2026-04-05", "Boucherie Lenoir", "", "900.00"),
      doc("c2", "2026-04-15", "Boucherie Lenoir", "", "1100.00"),
      doc("c3", "2026-04-25", "Boucherie Lenoir", "", "1000.00"),
    ];
    const withCredit = pennylaneChargeLines({
      invoices: [
        { ...inv("rel", "2026-04-30", "3000.00", food), number: "REL-04", thirdParty: "Boucherie Lenoir" },
        {
          ...inv("av", "2026-04-18", "80.00", food),
          number: "AV-1",
          thirdParty: "Boucherie Lenoir",
          raw: { currency_amount_before_tax: "80.00", is_credit_note: true },
        },
      ],
      mapping: new Map(),
      altairPurchases: apr,
    });
    expect(withCredit.skipped.map((x) => [x.recordId, x.reason, x.statementOf])).toEqual([
      ["rel", "to_confirm", ["c1", "c2", "c3"]],
    ]);
    expect(withCredit.purchases.map((x) => [x.invoiceId, x.amountHt])).toEqual([["pennylane:av:food", "-80.00"]]);
    // Relevé précédent tranché sur deux livraisons seulement : la 3e (avant lui) est retirée par la borne, mais la fenêtre de
    // 35 jours l'aurait retenue. La fenêtre entière est alors proposée « à confirmer ».
    const leftover = pennylaneChargeLines({
      invoices: [
        { ...inv("p1", "2026-04-20", "300.00", food), number: "REL-A", thirdParty: "Boucherie Lenoir" },
        { ...inv("p2", "2026-05-10", "900.00", food), number: "REL-B", thirdParty: "Boucherie Lenoir" },
      ],
      mapping: new Map(),
      altairPurchases: [
        doc("e1", "2026-04-10", "Boucherie Lenoir", "", "150.00"),
        doc("e2", "2026-04-12", "Boucherie Lenoir", "", "150.00"),
        doc("e3", "2026-04-18", "Boucherie Lenoir", "", "400.00"),
        doc("e4", "2026-05-05", "Boucherie Lenoir", "", "500.00"),
      ],
      decisions: new Map([
        ["p1", { purchaseInvoiceId: "e1", decision: "same" as const, coveredInvoiceIds: ["e1", "e2"] }],
      ]),
    });
    expect(leftover.skipped.map((x) => [x.recordId, x.reason, x.statementOf])).toEqual([
      ["p1", "altair_purchases", ["e1", "e2"]],
      ["p2", "to_confirm", ["e3", "e4"]],
    ]);
    expect(leftover.purchases).toEqual([]);
    // Relevé d'avril tranché « pièce distincte » : il borne quand même la fenêtre de mai (livraisons de mai seules : 2 000 €).
    const distinctBound = pennylaneChargeLines({
      invoices: [
        { ...inv("a", "2026-04-30", "3000.00", food), number: "REL-04", thirdParty: "Boucherie Lenoir" },
        { ...inv("m", "2026-05-30", "2000.00", food), number: "REL-05", thirdParty: "Boucherie Lenoir" },
      ],
      mapping: new Map(),
      altairPurchases: [
        doc("f1", "2026-04-25", "Boucherie Lenoir", "", "1000.00"),
        doc("f2", "2026-05-08", "Boucherie Lenoir", "", "800.00"),
        doc("f3", "2026-05-20", "Boucherie Lenoir", "", "1200.00"),
      ],
      decisions: new Map([["a", { purchaseInvoiceId: "f1", decision: "distinct" as const }]]),
    });
    expect(distinctBound.skipped.map((x) => [x.recordId, x.reason, x.statementOf])).toEqual([
      ["m", "to_confirm", ["f2", "f3"]],
    ]);
    expect(distinctBound.purchases.map((x) => x.invoiceId)).toEqual(["pennylane:a:food"]);
    // Pièce ordinaire non reconnue comme relevé : elle borne en second recours.
    const plainBound = pennylaneChargeLines({
      invoices: [
        { ...inv("a", "2026-04-30", "45.00", food), number: "F-9", thirdParty: "Boucherie Lenoir" },
        { ...inv("m", "2026-05-30", "2000.00", food), number: "REL-05", thirdParty: "Boucherie Lenoir" },
      ],
      mapping: new Map(),
      altairPurchases: [
        doc("f1", "2026-04-26", "Boucherie Lenoir", "", "1000.00"),
        doc("f2", "2026-05-08", "Boucherie Lenoir", "", "800.00"),
        doc("f3", "2026-05-20", "Boucherie Lenoir", "", "1200.00"),
      ],
    });
    expect(plainBound.skipped.map((x) => [x.recordId, x.reason, x.statementOf])).toEqual([
      ["m", "to_confirm", ["f2", "f3"]],
    ]);
    // Une facture ordinaire plus récente du fournisseur ne masque pas la borne d'avant (le second recours essaie chaque pièce).
    const later = pennylaneChargeLines({
      invoices: [
        { ...inv("a", "2026-04-30", "45.00", food), number: "F-9", thirdParty: "Boucherie Lenoir" },
        { ...inv("x", "2026-05-15", "30.00", food), number: "F-10", thirdParty: "Boucherie Lenoir" },
        { ...inv("m", "2026-05-30", "2000.00", food), number: "REL-05", thirdParty: "Boucherie Lenoir" },
      ],
      mapping: new Map(),
      altairPurchases: [
        doc("f1", "2026-04-26", "Boucherie Lenoir", "", "1000.00"),
        doc("f2", "2026-05-08", "Boucherie Lenoir", "", "800.00"),
        doc("f3", "2026-05-20", "Boucherie Lenoir", "", "1200.00"),
      ],
    });
    expect(later.skipped.map((x) => [x.recordId, x.reason, x.statementOf])).toEqual([
      ["m", "to_confirm", ["f2", "f3"]],
    ]);
  });

  it("NEW-001 : 5 000 pièces Pennylane face à 5 000 achats ALTAIR, rapprochées en temps quasi linéaire", () => {
    const day = (i: number) => new Date(Date.UTC(2026, 0, 1) + (i % 365) * 86_400_000).toISOString().slice(0, 10);
    const invoices = Array.from({ length: 5000 }, (_, i) => ({
      ...inv(`v${i}`, day(i), `${100 + (i % 97)}.00`, [{ label: "Food" }]),
      number: `PN-${i}`,
      thirdParty: `Fournisseur ${i % 40}`,
    }));
    const altairPurchases = Array.from({ length: 5000 }, (_, i) =>
      doc(`a${i}`, day(i), `Fournisseur ${i % 40}`, i % 2 ? `PN-${i}` : `AL-${i}`, `${100 + (i % 97)}.00`),
    );
    const t0 = performance.now();
    const r = pennylaneChargeLines({ invoices, mapping: new Map(), altairPurchases });
    const ms = performance.now() - t0;
    expect(r.skipped.filter((x) => x.reason === "altair_purchases")).toHaveLength(5000);
    expect(ms).toBeLessThan(3000);
  });

  it("NEW-002 : décision gardée par pièce, « même pièce » écartée, « pièce distincte » comptée", () => {
    const food = [{ label: "Food" }];
    const invoices = [{ ...inv("n1", "2026-03-05", "420.00", food), number: null, thirdParty: "Primeurs Martin" }];
    const altairPurchases = [doc("p", "2026-03-04", "Primeurs Martin", "", "418.40")];
    const same = pennylaneChargeLines({
      invoices,
      mapping: new Map(),
      altairPurchases,
      decisions: new Map([["n1", { purchaseInvoiceId: "p", decision: "same" as const }]]),
    });
    expect(same.skipped.map((x) => [x.reason, x.matchedInvoiceId])).toEqual([["altair_purchases", "p"]]);
    expect(same.purchases).toEqual([]);
    const distinct = pennylaneChargeLines({
      invoices,
      mapping: new Map(),
      altairPurchases,
      decisions: new Map([["n1", { purchaseInvoiceId: "p", decision: "distinct" as const }]]),
    });
    expect(distinct.skipped).toEqual([]);
    expect(distinct.purchases.map((x) => x.amountHt)).toEqual(["420.00"]);
    // Décision sur une facture ALTAIR disparue : sans effet, la pièce redevient « à confirmer » ou comptée selon les règles.
    const gone = pennylaneChargeLines({
      invoices,
      mapping: new Map(),
      altairPurchases,
      decisions: new Map([["n1", { purchaseInvoiceId: "autre", decision: "same" as const }]]),
    });
    expect(gone.skipped.map((x) => x.reason)).toEqual(["to_confirm"]);
  });

  it("FIN-002 / FIN-003 : loyer trimestriel et assurance annuelle étalés en parts mensuelles égales", () => {
    const r = pennylaneChargeLines({
      invoices: [
        inv("L", "2026-01-05", "9000.00", [{ label: "Loyers" }]),
        inv("A", "2026-01-10", "6000.00", [{ label: "Assurances" }]),
      ],
      mapping: new Map(),
      altairPurchases: [],
      spreads: new Map([
        ["loyers", 3],
        ["assurances", 12],
      ]),
    });
    const rent = r.lines.filter((l) => l.category === "rent");
    expect(rent.map((l) => [l.periodStart, l.periodEnd, l.amountHt])).toEqual([
      ["2026-01-01", "2026-01-31", "3000.00"],
      ["2026-02-01", "2026-02-28", "3000.00"],
      ["2026-03-01", "2026-03-31", "3000.00"],
    ]);
    const ins = r.lines.filter((l) => l.recordId === "A");
    expect(ins).toHaveLength(12);
    expect(ins[11]!.periodStart).toBe("2026-12-01");
    expect(Money.sum(ins.map((l) => Money.of(l.amountHt))).toFixed()).toBe("6000.00");
    // Les saisies manuelles du trimestre sont remplacées sur toute la période couverte par la pièce.
    const repl = replacedByPennylane(
      [
        { id: "jan", establishmentId: "e1", category: "rent", periodStart: "2026-01-01", periodEnd: "2026-01-31" },
        { id: "fev", establishmentId: "e1", category: "rent", periodStart: "2026-02-01", periodEnd: "2026-02-28" },
        { id: "mar", establishmentId: "e1", category: "rent", periodStart: "2026-03-01", periodEnd: "2026-03-31" },
        { id: "avr", establishmentId: "e1", category: "rent", periodStart: "2026-04-01", periodEnd: "2026-04-30" },
      ],
      r.lines,
    );
    expect(repl.replaced.map((x) => x.id)).toEqual(["jan", "fev", "mar"]);
  });

  it("une charge saisie du même poste et de la même période est remplacée ; la paie saisie jamais", () => {
    const lines = [
      {
        id: "pennylane:1:rent",
        recordId: "1",
        establishmentId: "e1",
        category: "rent" as const,
        date: "2026-12-05",
        periodStart: "2026-12-01",
        periodEnd: "2026-12-31",
        amountHt: "2000.00",
        label: "Loyers",
        supplier: null,
      },
    ];
    const r = replacedByPennylane(
      [
        { id: "a", establishmentId: "e1", category: "rent", periodStart: "2026-12-01", periodEnd: "2026-12-31" },
        { id: "b", establishmentId: "e1", category: "rent", periodStart: "2026-11-01", periodEnd: "2026-11-30" },
        { id: "c", establishmentId: "e2", category: "rent", periodStart: "2026-12-01", periodEnd: "2026-12-31" },
        { id: "d", establishmentId: "e1", category: "energy", periodStart: "2026-12-01", periodEnd: "2026-12-31" },
      ],
      lines,
    );
    expect(r.replaced.map((x) => x.id)).toEqual(["a"]);
  });
});
