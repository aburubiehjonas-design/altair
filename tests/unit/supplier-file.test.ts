import { describe, expect, it } from "vitest";
import { categoryOfFamily, readPackaging, splitFamily, suppliersFromTable } from "@/lib/imports/supplier-file";
import { iconCandidates, isPublicHost, siteDomainFromEmails } from "@/lib/purchasing/supplier-logo-fetch";
import { orderMailboxes, supplierSchema } from "@/lib/services/purchases";
import { euros, qty, renderOrderPdf, unitEuros } from "@/lib/purchasing/order-pdf";

describe("Import fournisseurs : lecture", () => {
  it("famille « Famille - Nom » et catégorie d'achat", () => {
    expect(splitFamily("Fruits & Légumes - Primeur Exemple")).toEqual({ family: "Fruits & Légumes", name: "Primeur Exemple" });
    expect(splitFamily("Grossiste")).toEqual({ family: null, name: "Grossiste" });
    expect(["Vins & Champagne", "Thé & Café", "Hygiène & Consommable", "Petit matériel", "BOF"].map(categoryOfFamily)).toEqual(["beverage", "beverage", "cleaning_maintenance", "other", "food"]);
  });

  it("conditionnements : unité, contenu converti en kg ou L, bouteilles comptées", () => {
    const r = (l: string, eq: string | null = null) => { const p = readPackaging(l, eq, "x"); return [p.unit, p.packLabel, p.packSize]; };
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
    const s = suppliersFromTable([["Fournisseur", "E-mail des commandes", "SIRET", "Minimum de commande"], ["Boisson - Cave", "a@cave.example; b@cave.example", "123 456 789 00012", "150"]]);
    expect(s[0]).toMatchObject({ name: "Cave", orderEmails: ["a@cave.example", "b@cave.example"], siret: "12345678900012", minOrderHt: "150.00" });
  });
});

describe("E-mails des commandes", () => {
  it("une à cinq adresses, sinon l'e-mail de la fiche", () => {
    expect(supplierSchema.parse({ name: "Cave", orderEmail: "A@cave.example ; b@cave.example" }).orderEmail).toBe("a@cave.example, b@cave.example");
    expect(supplierSchema.safeParse({ name: "Cave", orderEmail: "pas-une-adresse" }).success).toBe(false);
    expect(orderMailboxes({ orderEmail: "a@x.example, b@x.example", email: "c@x.example" })).toEqual(["a@x.example", "b@x.example"]);
    expect(orderMailboxes({ orderEmail: null, email: "C@x.example" })).toEqual(["c@x.example"]);
  });
});

describe("Logo du fournisseur", () => {
  it("domaine du site d'après les e-mails, hors messageries grand public", () => {
    expect(siteDomainFromEmails(["a@gmail.com", "commandes@cave.example", "b@cave.example"])).toBe("cave.example");
    expect(siteDomainFromEmails(["a@orange.fr"])).toBeNull();
  });
  it("icônes PNG de la page, la plus grande d'abord, jamais SVG ni ICO ni http", () => {
    const html = '<link rel="icon" href="/favicon.ico"><link rel="icon" type="image/png" sizes="32x32" href="/f32.png"><link rel="apple-touch-icon" sizes="180x180" href="https://cdn.example/a.png"><link rel="icon" href="http://x.example/i.png"><link rel="icon" href="/logo.svg">';
    expect(iconCandidates(html, "https://www.cave.example/")).toEqual(["https://cdn.example/a.png", "https://www.cave.example/f32.png"]);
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
    expect([euros("1234.5"), unitEuros("0.49"), unitEuros("0.4567"), qty("2.5000")]).toEqual(["1 234,50 €", "0,49 €", "0,4567 €", "2,5"]);
    const pdf = await renderOrderPdf({ number: "BC-2026-0001", orderedOn: "2026-12-05", deliveryOn: "2026-12-08", supplier: { name: "Primeur", lines: ["France"] }, delivery: { name: "Restaurant", lines: [] },
      lines: [{ name: "Tomate", ref: "T1", packaging: "kg", unitPriceHt: "2.4", quantity: "3", lineHt: "7.2" }], linesHt: "7.2", deliveryFeeHt: null, totalHt: "7.2", comment: null, issuer: "Restaurant" });
    expect(Buffer.from(pdf).subarray(0, 5).toString()).toBe("%PDF-");
  });
});
