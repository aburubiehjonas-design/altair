import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { createInvoice, createSupplier } from "@/lib/services/purchases";
import { getOperatingResult } from "@/lib/services/reporting";
import { setPennylaneCategorySpread } from "@/lib/services/pennylane-categories";
import { Money } from "@/lib/finance";
import { makeTenant, resetTestDatabase } from "./helpers";

// FIN-001 (relecture du lot 3) : jumelles cherchées sur toute la fenêtre des pièces Pennylane, quasi-jumelles « à confirmer ».
// Données fictives uniquement, pièces Pennylane posées directement (aucune requête réseau).
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;

async function pennylaneInvoice(o: { number: string | null; thirdParty: string; date: string; ht: string; label: string }) {
  await db.insert(schema.pennylaneRecords).values({
    organizationId: A.ctx.organizationId, establishmentId: est, kind: "supplier_invoice", externalId: `ext-${o.number ?? ""}-${o.date}-${o.ht}`, number: o.number, thirdParty: o.thirdParty,
    date: o.date, raw: { currency_amount_before_tax: o.ht }, categories: [{ id: "1", label: o.label, weight: "1", groupId: null }],
  });
}
async function altairInvoice(supplierId: string, number: string, date: string, category: "insurance" | "food", ht: string) {
  await createInvoice(A.ctx, { establishmentId: est, supplierId, invoiceNumber: number, invoiceDate: date,
    lines: [{ label: category === "food" ? "Légumes" : "Assurance multirisque", category, quantity: "1", unit: "pièce", unitPriceHt: ht, vatRate: category === "food" ? "5.5" : "20", trackPrice: false }] });
}
const charge = (r: Awaited<ReturnType<typeof getOperatingResult>>, c: string) => r.chargesByCategory.find((x) => x.category === c)?.amountHt ?? null;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Jumelles");
  const co = await createCompany(A.ctx, { legalName: "Jumelles SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Jumelles Paris" })).id;
});
afterAll(async () => { await pool.end(); });

describe("Pennylane et achats ALTAIR : chaque pièce comptée une fois", () => {
  it("assurance annuelle étalée : la jumelle ALTAIR d'un mois précédent écarte aussi les parts des mois suivants", async () => {
    const sup = (await createSupplier(A.ctx, { name: "Assureur Mutuel" })).id;
    await altairInvoice(sup, "ASS-2026", "2026-01-10", "insurance", "1200.00");
    await pennylaneInvoice({ number: "ASS-2026", thirdParty: "Assureur Mutuel", date: "2026-01-10", ht: "1200.00", label: "Assurances" });
    await setPennylaneCategorySpread(A.ctx, { label: "Assurances", months: 12 });
    // Février : la facture ALTAIR (janvier) est hors de la période, mais la pièce Pennylane étalée est bien la même.
    const feb = await getOperatingResult(A.ctx, [est], { from: "2026-02-01", to: "2026-02-28" });
    expect(charge(feb, "insurance")).toBeNull(); // avant correctif : 100,00 € de plus chaque mois
    // Sur l'année : 1 200 € une seule fois (la facture ALTAIR).
    const year = await getOperatingResult(A.ctx, [est], { from: "2026-01-01", to: "2026-12-31" });
    expect(charge(year, "insurance")).toBe("1200.00");
  });

  it("quasi-jumelle (même fournisseur, montant à 1,60 € près, la veille) : « à confirmer », jamais deux fois la marchandise", async () => {
    const sup = (await createSupplier(A.ctx, { name: "Primeurs Martin" })).id;
    await altairInvoice(sup, "PM-1", "2026-03-04", "food", "418.40");
    await pennylaneInvoice({ number: null, thirdParty: "Primeurs Martin SARL", date: "2026-03-05", ht: "420.00", label: "Food" });
    const r = await getOperatingResult(A.ctx, [est], { from: "2026-03-01", to: "2026-03-31" });
    expect(r.costOfGoods.value === null ? null : Money.of(r.costOfGoods.value).toFixed()).toBe("418.40");
    expect(r.operatingResult.warnings.join(" ")).toMatch(/1 facture\(s\) Pennylane à confirmer \(420,00 € HT\) : Facture \(Primeurs Martin SARL\) du 05\/03\/2026, 420,00 € HT/);
  });

  it("NEW-003 : une quasi-jumelle étalée reste signalée dans chacun des mois qu'elle aurait couverts", async () => {
    const sup = (await createSupplier(A.ctx, { name: "Assur Pro" })).id;
    await altairInvoice(sup, "AP-1", "2026-06-01", "insurance", "2400.00");
    await pennylaneInvoice({ number: null, thirdParty: "Assur Pro", date: "2026-06-02", ht: "2410.00", label: "Assurances" });
    const aug = await getOperatingResult(A.ctx, [est], { from: "2026-08-01", to: "2026-08-31" });
    expect(aug.operatingResult.warnings.join(" ")).toMatch(/à confirmer .*du 02\/06\/2026, 2410,00 € HT, facture d'un mois précédent étalée sur cette période/);
    const next = await getOperatingResult(A.ctx, [est], { from: "2027-06-01", to: "2027-06-30" });
    expect(next.operatingResult.warnings.join(" ")).not.toMatch(/Assur Pro/);
  });

  it("deux pièces Pennylane identiques pour une seule facture ALTAIR : une seule est écartée", async () => {
    const sup = (await createSupplier(A.ctx, { name: "Cave Dupont" })).id;
    await altairInvoice(sup, "CD-9", "2026-05-12", "food", "250.00");
    await pennylaneInvoice({ number: null, thirdParty: "Cave Dupont", date: "2026-05-12", ht: "250.00", label: "Food" });
    await pennylaneInvoice({ number: null, thirdParty: "Cave Dupont", date: "2026-05-13", ht: "250.00", label: "Food" });
    const r = await getOperatingResult(A.ctx, [est], { from: "2026-05-01", to: "2026-05-31" });
    expect(Money.of(r.costOfGoods.value!).toFixed()).toBe("500.00");
  });
});
