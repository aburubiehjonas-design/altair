import { describe, expect, it } from "vitest";
import { Money } from "@/lib/finance";
import { categoryKey, embeddedCategories, isUncategorized, parseCategoryLinks, pennylaneChargeLines, replacedByPennylane, splitByCategories, suggestTarget, supplierInvoiceHt } from "@/lib/pennylane/categories";

describe("Correspondance automatique par nom (FIN-PENNY-001)", () => {
  it("catégories Pennylane du Soleil d'Or (capture du 01/12/2026)", () => {
    const got = Object.fromEntries(["Non catégorisé", "Comptable", "Beverage", "Amende", "Assurance", "Juridique", "Logiciels", "Loyers", "Energie", "Food", "Prestataire externe", "PTT", "Abonnement", "Maintenance", "Petit Matériel", "Consommable", "rh", "Marketing"]
      .map((l) => [l, suggestTarget(l)]));
    expect(got).toEqual({
      "Non catégorisé": null, Comptable: "fees", Beverage: "beverage", Amende: "other", Assurance: "insurance", Juridique: "fees", Logiciels: "telecom_software", Loyers: "rent",
      Energie: "energy", Food: "food", "Prestataire externe": "fees", PTT: "telecom_software", Abonnement: "telecom_software", Maintenance: "cleaning_maintenance",
      "Petit Matériel": "cleaning_maintenance", Consommable: "cleaning_maintenance", rh: "payroll", Marketing: "marketing",
    });
    expect(suggestTarget("Ventes restaurant")).toBe("ignore");
    expect(suggestTarget("Truc inconnu")).toBeNull();
    expect(isUncategorized("Non  catégorisé")).toBe(true);
    expect(categoryKey("Énergie / Gaz")).toBe("energie gaz");
  });

  it("lecture tolérante des catégories (forme documentée v2)", () => {
    expect(parseCategoryLinks([{ id: 1, label: "Food", weight: "0.7", category_group: { id: 9 } }, { label: "sans id" }, null])).toEqual([{ id: "1", label: "Food", weight: "0.7", groupId: "9" }]);
    expect(embeddedCategories({ categories: [{ id: 2, label: "Loyers", weight: "1" }] })).toEqual([{ id: "2", label: "Loyers", weight: "1", groupId: null }]);
    expect(embeddedCategories({})).toBeNull();
    expect(supplierInvoiceHt({ amount: "120.00", currency_amount_before_tax: "100.00" })).toBe("100.00");
    expect(supplierInvoiceHt({ amount: "120.00", tax: "20.00" })).toBe("100.00");
    expect(supplierInvoiceHt({ amount: "120.00" })).toBeNull(); // jamais le TTC à la place du HT
  });

  it("ventilation au prorata des poids, « Non catégorisé » à part", () => {
    const r = splitByCategories(Money.of("100.00"), parseCategoryLinks([{ id: 1, label: "Food", weight: "0.7" }, { id: 2, label: "Non catégorisé", weight: "0.3" }]), new Map());
    expect(r.parts.map((p) => [p.target, p.amountHt.toFixed()])).toEqual([["food", "70.00"]]);
    expect(r.unsorted.map((u) => [u.reason, u.amountHt.toFixed()])).toEqual([["uncategorized", "30.00"]]);
    // Choix manuel prioritaire ; « à ranger » (null) n'est pas compté.
    const m = splitByCategories(Money.of("10.00"), parseCategoryLinks([{ id: 3, label: "Divers bar", weight: "1" }]), new Map([["divers bar", "beverage" as const]]));
    expect(m.parts[0]!.target).toBe("beverage");
    expect(splitByCategories(Money.of("10.00"), parseCategoryLinks([{ id: 3, label: "Food", weight: "1" }]), new Map([["food", null]])).unsorted[0]!.reason).toBe("unmapped");
  });
});

describe("Charges du résultat (FIN-PENNY-002)", () => {
  const inv = (id: string, date: string, ht: string, cats: { label: string; weight?: string }[] | null) =>
    ({ id, establishmentId: "e1", date, number: id, thirdParty: "Fournisseur", raw: { currency_amount_before_tax: ht }, categories: cats ? parseCategoryLinks(cats.map((c, i) => ({ id: i + 1, weight: "1", ...c }))) : null });

  const doc = (invoiceId: string, date: string, supplier: string, number: string, totalHt: string) => ({ invoiceId, establishmentId: "e1", date, supplier, number, totalHt });

  it("loyer sur le mois, marchandises en achats datés, personnel non compté, même pièce qu'ALTAIR comptée une fois", () => {
    const r = pennylaneChargeLines({
      invoices: [inv("1", "2026-12-05", "2000.00", [{ label: "Loyers" }]), inv("2", "2026-12-03", "300.00", [{ label: "Food" }]), inv("3", "2026-12-03", "80.00", [{ label: "Beverage" }]),
        inv("4", "2026-12-04", "500.00", [{ label: "rh" }]), inv("5", "2026-12-04", "50.00", [{ label: "Non catégorisé" }]), inv("6", "2026-12-04", "40.00", null)],
      mapping: new Map(), altairPurchases: [doc("a3", "2026-12-03", "Fournisseur", "3", "80.00")],
    });
    expect(r.lines.map((l) => [l.category, l.periodStart, l.periodEnd, l.amountHt])).toEqual([["rent", "2026-12-01", "2026-12-31", "2000.00"]]);
    expect(r.purchases.map((p) => [p.category, p.date, p.amountHt])).toEqual([["food", "2026-12-03", "300.00"]]);
    expect(r.skipped.map((s) => s.reason).sort()).toEqual(["altair_purchases", "no_category", "payroll", "uncategorized"]);
    expect(r.skipped.find((s) => s.reason === "altair_purchases")!.matchedInvoiceId).toBe("a3");
  });

  it("FIN-001 : une facture ALTAIR n'écarte jamais les autres factures Pennylane du même poste", () => {
    const r = pennylaneChargeLines({
      invoices: [inv("F1", "2026-02-03", "3000.00", [{ label: "Food" }]), inv("F2", "2026-02-10", "3000.00", [{ label: "Food" }]), inv("F3", "2026-02-17", "3000.00", [{ label: "Food" }])],
      mapping: new Map(), altairPurchases: [doc("b1", "2026-02-12", "Boulangerie du coin", "BL-77", "50.00")],
    });
    expect(Money.sum(r.purchases.map((p) => Money.of(p.amountHt))).toFixed()).toBe("9000.00");
    expect(r.skipped).toEqual([]);
  });

  it("même pièce reconnue par numéro (fournisseur écrit autrement) ou par fournisseur + montant à 3 jours près", () => {
    const byNumber = pennylaneChargeLines({ invoices: [{ ...inv("x", "2026-03-02", "1200.00", [{ label: "Food" }]), number: "FA-2026-0042", thirdParty: "METRO France SAS" }],
      mapping: new Map(), altairPurchases: [doc("m", "2026-03-02", "Metro", "fa 2026 0042", "1200.00")] });
    expect(byNumber.purchases).toEqual([]);
    const byAmount = pennylaneChargeLines({ invoices: [{ ...inv("y", "2026-03-05", "418.40", [{ label: "Food" }]), number: null, thirdParty: "Primeurs Martin" }],
      mapping: new Map(), altairPurchases: [doc("p", "2026-03-03", "Primeurs Martin SARL", "", "418.40")] });
    expect(byAmount.purchases).toEqual([]);
    const other = pennylaneChargeLines({ invoices: [{ ...inv("z", "2026-03-20", "418.40", [{ label: "Food" }]), number: null, thirdParty: "Primeurs Martin" }],
      mapping: new Map(), altairPurchases: [doc("p", "2026-03-03", "Primeurs Martin SARL", "", "418.40")] });
    expect(other.purchases).toHaveLength(1);
  });

  it("rapprochement une pour une, avoirs signés, quasi-jumelles « à confirmer »", () => {
    const food = [{ label: "Food" }];
    // Deux pièces Pennylane identiques, une seule facture ALTAIR : une seule écartée.
    const two = pennylaneChargeLines({ invoices: [{ ...inv("a", "2026-03-05", "250.00", food), number: null, thirdParty: "Cave Dupont" }, { ...inv("b", "2026-03-06", "250.00", food), number: null, thirdParty: "Cave Dupont" }],
      mapping: new Map(), altairPurchases: [doc("c", "2026-03-05", "Cave Dupont", "", "250.00")] });
    expect(two.skipped.map((x) => x.reason)).toEqual(["altair_purchases"]);
    expect(two.purchases).toHaveLength(1);
    // Un avoir Pennylane n'est jamais la jumelle d'une facture ALTAIR du même montant.
    const credit = pennylaneChargeLines({ invoices: [{ ...inv("d", "2026-03-05", "-418.40", food), number: null, thirdParty: "Primeurs Martin" }],
      mapping: new Map(), altairPurchases: [doc("p", "2026-03-05", "Primeurs Martin", "", "418.40")] });
    expect(credit.skipped).toEqual([]);
    expect(credit.purchases.map((x) => x.amountHt)).toEqual(["-418.40"]);
    // Avoir reconnu par son drapeau (montant positif dans Pennylane) : il diminue le coût, jamais compté en positif (NEW-005).
    const flagged = pennylaneChargeLines({ invoices: [
      { ...inv("f", "2026-03-05", "120.00", food), raw: { currency_amount_before_tax: "120.00", is_credit_note: true } },
      { ...inv("g", "2026-03-06", "300.00", [{ label: "Loyers" }]), raw: { currency_amount_before_tax: "300.00", document_type: "credit_note" } }],
      mapping: new Map(), altairPurchases: [] });
    expect(flagged.purchases.map((x) => x.amountHt)).toEqual(["-120.00"]);
    expect(flagged.lines.map((x) => x.amountHt)).toEqual(["-300.00"]);
    // Quasi-jumelles : non comptées, signalées avec la facture ALTAIR concernée.
    const near = pennylaneChargeLines({ invoices: [
      { ...inv("n1", "2026-03-05", "420.00", food), number: null, thirdParty: "Primeurs Martin" }, // montant à 1,60 € près, la veille
      { ...inv("n2", "2026-03-09", "999.00", food), number: "FA-77", thirdParty: "Autre nom" }, // même numéro, rien d'autre
      { ...inv("n3", "2026-03-20", "75.00", food), number: null, thirdParty: "Nom différent" }], // même montant, 2 jours
    mapping: new Map(), altairPurchases: [doc("p", "2026-03-04", "Primeurs Martin", "", "418.40"), doc("m", "2026-03-01", "Metro", "FA-77", "10.00"), doc("q", "2026-03-18", "Boulanger", "", "75.00")] });
    expect(near.skipped.map((x) => [x.recordId, x.reason, x.matchedInvoiceId])).toEqual([["n1", "to_confirm", "p"], ["n2", "to_confirm", "m"], ["n3", "to_confirm", "q"]]);
    expect(near.purchases).toEqual([]);
  });

  it("FIN-002 / FIN-003 : loyer trimestriel et assurance annuelle étalés en parts mensuelles égales", () => {
    const r = pennylaneChargeLines({
      invoices: [inv("L", "2026-01-05", "9000.00", [{ label: "Loyers" }]), inv("A", "2026-01-10", "6000.00", [{ label: "Assurances" }])],
      mapping: new Map(), altairPurchases: [], spreads: new Map([["loyers", 3], ["assurances", 12]]),
    });
    const rent = r.lines.filter((l) => l.category === "rent");
    expect(rent.map((l) => [l.periodStart, l.periodEnd, l.amountHt])).toEqual([["2026-01-01", "2026-01-31", "3000.00"], ["2026-02-01", "2026-02-28", "3000.00"], ["2026-03-01", "2026-03-31", "3000.00"]]);
    const ins = r.lines.filter((l) => l.recordId === "A");
    expect(ins).toHaveLength(12);
    expect(ins[11]!.periodStart).toBe("2026-12-01");
    expect(Money.sum(ins.map((l) => Money.of(l.amountHt))).toFixed()).toBe("6000.00");
    // Les saisies manuelles du trimestre sont remplacées sur toute la période couverte par la pièce.
    const repl = replacedByPennylane([
      { id: "jan", establishmentId: "e1", category: "rent", periodStart: "2026-01-01", periodEnd: "2026-01-31" },
      { id: "fev", establishmentId: "e1", category: "rent", periodStart: "2026-02-01", periodEnd: "2026-02-28" },
      { id: "mar", establishmentId: "e1", category: "rent", periodStart: "2026-03-01", periodEnd: "2026-03-31" },
      { id: "avr", establishmentId: "e1", category: "rent", periodStart: "2026-04-01", periodEnd: "2026-04-30" },
    ], r.lines);
    expect(repl.replaced.map((x) => x.id)).toEqual(["jan", "fev", "mar"]);
  });

  it("une charge saisie du même poste et de la même période est remplacée ; la paie saisie jamais", () => {
    const lines = [{ id: "pennylane:1:rent", recordId: "1", establishmentId: "e1", category: "rent" as const, date: "2026-12-05", periodStart: "2026-12-01", periodEnd: "2026-12-31", amountHt: "2000.00", label: "Loyers", supplier: null }];
    const r = replacedByPennylane([
      { id: "a", establishmentId: "e1", category: "rent", periodStart: "2026-12-01", periodEnd: "2026-12-31" },
      { id: "b", establishmentId: "e1", category: "rent", periodStart: "2026-11-01", periodEnd: "2026-11-30" },
      { id: "c", establishmentId: "e2", category: "rent", periodStart: "2026-12-01", periodEnd: "2026-12-31" },
      { id: "d", establishmentId: "e1", category: "energy", periodStart: "2026-12-01", periodEnd: "2026-12-31" },
    ], lines);
    expect(r.replaced.map((x) => x.id)).toEqual(["a"]);
  });
});
