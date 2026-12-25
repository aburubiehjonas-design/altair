import { describe, expect, it } from "vitest";
import {
  classifyTransaction,
  indexInvoices,
  matchTransaction,
  netVat,
  vatPeriods,
  type InvoiceCandidate,
} from "@/lib/bank/cash-rules";
import { DEFAULT_RULES, categorize } from "@/lib/bank/rules";
import { mapRecord } from "@/lib/pennylane/client";

const inv = (o: Partial<InvoiceCandidate>): InvoiceCandidate => ({
  ref: "r1",
  source: "pennylane_supplier",
  label: "Metro",
  number: "F-1",
  amount: "300.00",
  date: "2026-11-10",
  dueDate: null,
  thirdParty: null,
  ...o,
});

describe("trésorerie Pennylane : règles pures", () => {
  it("classement : catégorie Pennylane d'abord, puis règles ALTAIR, sinon à classer", () => {
    const rules = [
      { keyword: "urssaf", direction: "out", category: "charges_sociales" },
      { keyword: "loyer", direction: "out", category: "loyer" },
    ];
    expect(classifyTransaction({ label: "PRLV X", amount: "-10", categories: ["Électricité"] }, rules)).toEqual({
      category: "energie",
      source: "pennylane",
    });
    expect(classifyTransaction({ label: "VIR LOYER SCI", amount: "-3200", categories: [] }, rules)).toEqual({
      category: "loyer",
      source: "rule",
    });
    expect(classifyTransaction({ label: "DIVERS", amount: "-3", categories: ["Catégorie inconnue"] }, rules)).toEqual({
      category: null,
      source: null,
    });
    // Une catégorie « vente » sur une sortie n'est pas reprise.
    expect(classifyTransaction({ label: "DIVERS", amount: "-3", categories: ["Ventes"] }, rules).category).toBeNull();
  });

  it.each([
    ["Fournitures de bureau", null],
    ["Réseaux sociaux", null],
    ["Magazines", null],
    ["Frais de paiement", "frais_bancaires"],
    ["Paie", "salaires"],
    ["Salaires et traitements", "salaires"],
    ["Cotisation foncière des entreprises", "impots_tva"],
    ["Charges sociales", "charges_sociales"],
    ["Matières premières", "fournisseurs"],
    ["Achats de marchandises", "fournisseurs"],
    ["Locations immobilières", "loyer"],
    ["Eau", "energie"],
    ["Prêts bancaires", "emprunt"],
  ])("catégorie Pennylane « %s » : mots entiers seulement (C19-020)", (label, category) => {
    expect(classifyTransaction({ label: "PRLV X", amount: "-10", categories: [label] }, []).category).toBe(category);
  });

  it("règles de départ : des produits frais ne sont pas des frais bancaires", () => {
    const of = (label: string) => categorize(label, "-10", DEFAULT_RULES);
    expect(of("PRLV METRO PRODUITS FRAIS")).toBeNull();
    expect(of("FRAIS BANCAIRES NOVEMBRE")).toBe("frais_bancaires");
    expect(of("FRAIS DE TENUE DE COMPTE")).toBe("frais_bancaires");
  });

  it("rapprochement facture : montant exact, sûr avec le numéro, ambigu = rien", () => {
    const used = new Set<string>();
    const m = matchTransaction(
      { amount: "-300.00", date: "2026-11-20", label: "PRLV METRO F-1", category: null },
      [inv({}), inv({ ref: "r2", number: "F-2", amount: "200.00" })],
      [],
      used,
    );
    expect(m).toMatchObject({ kind: "invoice", confidence: "sure", invoice: { ref: "r1" } });
    // Sens : une entrée ne paie pas une facture fournisseur.
    expect(
      matchTransaction({ amount: "300.00", date: "2026-11-20", label: "F-1", category: null }, [inv({})], [], used),
    ).toBeNull();
    // Deux factures identiques sans indice : aucun rapprochement.
    expect(
      matchTransaction(
        { amount: "-300.00", date: "2026-11-20", label: "PRLV", category: null },
        [inv({}), inv({ ref: "r3", number: "Z" })],
        [],
        used,
      ),
    ).toBeNull();
    // Une seule candidate sans indice : probable.
    expect(
      matchTransaction(
        { amount: "-300.00", date: "2026-11-20", label: "PRLV", category: null },
        [inv({ number: "Q" })],
        [],
        used,
      ),
    ).toMatchObject({ confidence: "probable" });
    // Facture datée plus de 5 jours après le paiement : écartée.
    expect(
      matchTransaction({ amount: "-300.00", date: "2026-11-01", label: "F-1", category: null }, [inv({})], [], used),
    ).toBeNull();
  });

  it("rapprochement ventes : remise carte exacte = sûre, commission jusqu'à 3 % = probable, espèces le jour même", () => {
    const sales = [
      { date: "2026-11-25", card: "1000.00", cash: "0" },
      { date: "2026-11-26", card: "800.00", cash: "150.00" },
    ];
    expect(
      matchTransaction(
        { amount: "1000.00", date: "2026-11-27", label: "REMISE CB", category: "ventes_cb" },
        [],
        sales,
        new Set(),
      ),
    ).toMatchObject({ kind: "sales", confidence: "sure", date: "2026-11-25", method: "card" });
    expect(
      matchTransaction(
        { amount: "780.00", date: "2026-11-27", label: "REMISE CB", category: "ventes_cb" },
        [],
        sales,
        new Set(),
      ),
    ).toMatchObject({ confidence: "probable", date: "2026-11-26" });
    expect(
      matchTransaction(
        { amount: "700.00", date: "2026-11-27", label: "REMISE CB", category: "ventes_cb" },
        [],
        sales,
        new Set(),
      ),
    ).toBeNull();
    expect(
      matchTransaction(
        { amount: "150.00", date: "2026-11-26", label: "VERSEMENT ESPECES", category: "ventes_especes" },
        [],
        sales,
        new Set(),
      ),
    ).toMatchObject({ method: "cash", confidence: "sure" });
    // Déjà utilisée : pas deux fois la même journée.
    expect(
      matchTransaction(
        { amount: "1000.00", date: "2026-11-27", label: "REMISE CB", category: "ventes_cb" },
        [],
        sales,
        new Set(["sales:card:2026-11-25"]),
      ),
    ).toBeNull();
  });

  it("échéances de TVA : mensuelle, trimestrielle, jour ramené à la fin du mois", () => {
    expect(vatPeriods("monthly", 19, "2026-11-30", "2026-12-29")).toEqual([
      { from: "2026-11-01", to: "2026-11-30", dueDate: "2026-12-19" },
    ]);
    expect(vatPeriods("quarterly", 24, "2026-11-30", "2027-02-27")).toEqual([
      { from: "2026-10-01", to: "2026-12-31", dueDate: "2027-01-24" },
    ]);
    expect(vatPeriods("monthly", 31, "2027-02-01", "2027-02-28")).toEqual([
      { from: "2027-01-01", to: "2027-01-31", dueDate: "2027-02-28" },
    ]);
    expect(netVat("690.91", "170.00")).toBe("520.91");
  });

  it("lecture Pennylane : solde du compte, TVA = TTC − HT, brouillons et devis jamais dus", () => {
    expect(mapRecord("bank_account", { id: 31, name: "Compte pro", currency: "EUR", balance: "100.15" })).toMatchObject(
      { kind: "bank_account", label: "Compte pro", amount: "100.1500", currency: "EUR" },
    );
    expect(
      mapRecord("supplier_invoice", {
        id: 1,
        amount: "120.00",
        currency_amount_before_tax: "100.00",
        tax: "100.00",
        payment_status: "to_be_paid",
        paid: false,
      }),
    ).toMatchObject({ tax: "20.00", paymentStatus: "unpaid" });
    expect(mapRecord("customer_invoice", { id: 2, amount: "50.00", status: "draft", paid: false })).toMatchObject({
      paymentStatus: "unknown",
    });
    expect(mapRecord("customer_invoice", { id: 3, amount: "50.00", status: "late", paid: false })).toMatchObject({
      paymentStatus: "unpaid",
    });
    expect(
      mapRecord("transaction", { id: 4, date: "2026-11-01", amount: "-10.00", bank_account: { id: 31 } }),
    ).toMatchObject({ bankAccountRef: "31", tax: null });
  });
});

describe("factures rangées par montant (C12-033)", () => {
  const facture = (ref: string, source: InvoiceCandidate["source"], amount: string, date = "2026-11-01") => ({
    ref,
    source,
    label: ref,
    number: ref,
    amount,
    date,
    dueDate: null,
    thirdParty: null,
  });
  const factures = [
    facture("F-1", "pennylane_supplier", "120.004"),
    facture("F-2", "altair_purchase", "120.00"),
    facture("C-1", "pennylane_customer", "120.00"),
    facture("AV-1", "pennylane_supplier", "-35.50"),
    facture("Z-1", "pennylane_customer", "0.00"),
    facture("TARD", "pennylane_supplier", "80.00", "2026-12-25"),
  ];
  const cherche = (amount: string, label: string, used = new Set<string>()) => {
    const tx = { amount, date: "2026-11-20", label, category: null };
    const direct = matchTransaction(tx, factures, [], used);
    // Même réponse avec la liste ou avec l'index préparé une fois.
    expect(matchTransaction(tx, indexInvoices(factures), [], used)).toEqual(direct);
    return direct?.kind === "invoice" ? direct.invoice.ref : null;
  };

  it("arrondi, sens, ambiguïté, facture déjà prise ou trop récente", () => {
    expect(cherche("-120.00", "VIR F-1")).toBe("F-1");
    expect(cherche("-120.00", "VIR sans numéro")).toBeNull();
    expect(cherche("-120.00", "VIR sans numéro", new Set(["F-1"]))).toBe("F-2");
    expect(cherche("120.00", "VIR reçu")).toBe("C-1");
    expect(cherche("0.00", "régularisation")).toBe("Z-1");
    expect(cherche("-80.00", "VIR TARD")).toBeNull();
    expect(cherche("-35.50", "VIR AV-1")).toBeNull();
  });
});
