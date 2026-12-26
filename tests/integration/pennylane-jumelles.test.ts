import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { cancelInvoice, createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { setPennylaneCategorySpread } from "@/lib/services/finance/pennylane-categories";
import { Money } from "@/lib/finance";
import { eq } from "drizzle-orm";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import {
  PennylaneMatchError,
  decidePennylaneMatch,
  pennylaneMatchReview,
  undoPennylaneMatch,
} from "@/lib/services/finance/pennylane-matches";
import { makeTenant, resetTestDatabase } from "./helpers";

// FIN-001 (relecture du lot 3) : jumelles cherchées sur toute la fenêtre des pièces Pennylane, quasi-jumelles « à confirmer ».
// Données fictives uniquement, pièces Pennylane posées directement (aucune requête réseau).
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;

async function pennylaneInvoice(o: {
  number: string | null;
  thirdParty: string;
  date: string;
  ht: string;
  label: string;
}) {
  return db
    .insert(schema.pennylaneRecords)
    .values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      kind: "supplier_invoice",
      externalId: `ext-${o.number ?? ""}-${o.date}-${o.ht}`,
      number: o.number,
      thirdParty: o.thirdParty,
      date: o.date,
      raw: { currency_amount_before_tax: o.ht },
      categories: [{ id: "1", label: o.label, weight: "1", groupId: null }],
    })
    .returning()
    .then((r) => r[0]!);
}
async function altairInvoice(
  supplierId: string,
  number: string,
  date: string,
  category: "insurance" | "food",
  ht: string,
) {
  return createInvoice(A.ctx, {
    establishmentId: est,
    supplierId,
    invoiceNumber: number,
    invoiceDate: date,
    lines: [
      {
        label: category === "food" ? "Légumes" : "Assurance multirisque",
        category,
        quantity: "1",
        unit: "pièce",
        unitPriceHt: ht,
        vatRate: category === "food" ? "5.5" : "20",
        trackPrice: false,
      },
    ],
  });
}
const charge = (r: Awaited<ReturnType<typeof getOperatingResult>>, c: string) =>
  r.chargesByCategory.find((x) => x.category === c)?.amountHt ?? null;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Jumelles");
  const co = await createCompany(A.ctx, { legalName: "Jumelles SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Jumelles Paris" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("Pennylane et achats ALTAIR : chaque pièce comptée une fois", () => {
  it("assurance annuelle étalée : la jumelle ALTAIR d'un mois précédent écarte aussi les parts des mois suivants", async () => {
    const sup = (await createSupplier(A.ctx, { name: "Assureur Mutuel" })).id;
    await altairInvoice(sup, "ASS-2026", "2026-01-10", "insurance", "1200.00");
    await pennylaneInvoice({
      number: "ASS-2026",
      thirdParty: "Assureur Mutuel",
      date: "2026-01-10",
      ht: "1200.00",
      label: "Assurances",
    });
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
    await pennylaneInvoice({
      number: null,
      thirdParty: "Primeurs Martin SARL",
      date: "2026-03-05",
      ht: "420.00",
      label: "Food",
    });
    const r = await getOperatingResult(A.ctx, [est], { from: "2026-03-01", to: "2026-03-31" });
    expect(r.costOfGoods.value === null ? null : Money.of(r.costOfGoods.value).toFixed()).toBe("418.40");
    expect(r.operatingResult.warnings.join(" ")).toMatch(
      /1 facture Pennylane à confirmer \(420,00 € HT\) : Facture \(Primeurs Martin SARL\) du 05\/03\/2026, 420,00 € HT/,
    );
  });

  it("NEW-003 : une quasi-jumelle étalée reste signalée dans chacun des mois qu'elle aurait couverts", async () => {
    const sup = (await createSupplier(A.ctx, { name: "Assur Pro" })).id;
    await altairInvoice(sup, "AP-1", "2026-06-01", "insurance", "2400.00");
    await pennylaneInvoice({
      number: null,
      thirdParty: "Assur Pro",
      date: "2026-06-02",
      ht: "2410.00",
      label: "Assurances",
    });
    const aug = await getOperatingResult(A.ctx, [est], { from: "2026-08-01", to: "2026-08-31" });
    expect(aug.operatingResult.warnings.join(" ")).toMatch(
      /à confirmer .*du 02\/06\/2026, 2410,00 € HT, facture d'un mois précédent étalée sur cette période/,
    );
    const next = await getOperatingResult(A.ctx, [est], { from: "2027-06-01", to: "2027-06-30" });
    expect(next.operatingResult.warnings.join(" ")).not.toMatch(/Assur Pro/);
  });

  it("deux pièces Pennylane identiques pour une seule facture ALTAIR : une seule est écartée", async () => {
    const sup = (await createSupplier(A.ctx, { name: "Cave Dupont" })).id;
    await altairInvoice(sup, "CD-9", "2026-05-12", "food", "250.00");
    await pennylaneInvoice({
      number: null,
      thirdParty: "Cave Dupont",
      date: "2026-05-12",
      ht: "250.00",
      label: "Food",
    });
    await pennylaneInvoice({
      number: null,
      thirdParty: "Cave Dupont",
      date: "2026-05-13",
      ht: "250.00",
      label: "Food",
    });
    const r = await getOperatingResult(A.ctx, [est], { from: "2026-05-01", to: "2026-05-31" });
    expect(Money.of(r.costOfGoods.value!).toFixed()).toBe("500.00");
  });

  it("NEW-002 : « même pièce » ou « pièce distincte » gardé par pièce, journalisé, annulable, droits vérifiés", async () => {
    const sup = (await createSupplier(A.ctx, { name: "Fromagerie Roux" })).id;
    const alt = await altairInvoice(sup, "FR-1", "2026-09-10", "food", "300.00");
    const rec = await pennylaneInvoice({
      number: null,
      thirdParty: "Fromagerie Roux",
      date: "2026-09-11",
      ht: "303.00",
      label: "Food",
    });
    const sep = { from: "2026-09-01", to: "2026-09-30" };
    const cogs = async () => Money.of((await getOperatingResult(A.ctx, [est], sep)).costOfGoods.value!).toFixed();
    const review = await pennylaneMatchReview(A.ctx, [est], "2026-09-30");
    const item = review.toConfirm.find((t) => t.recordId === rec.id)!;
    expect(item.altair.invoiceId).toBe(alt.id);
    expect(await cogs()).toBe("300.00");
    await decidePennylaneMatch(A.ctx, { recordId: rec.id, purchaseInvoiceId: alt.id, decision: "distinct" });
    expect(await cogs()).toBe("603.00");
    expect((await pennylaneMatchReview(A.ctx, [est], "2026-09-30")).toConfirm.some((t) => t.recordId === rec.id)).toBe(
      false,
    );
    await decidePennylaneMatch(A.ctx, { recordId: rec.id, purchaseInvoiceId: alt.id, decision: "same" });
    expect(await cogs()).toBe("300.00");
    const audit = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "pennylane.match.decide"));
    expect(audit).toHaveLength(2);
    expect(audit.every((a) => a.establishmentId === est)).toBe(true);
    await undoPennylaneMatch(A.ctx, rec.id);
    expect((await pennylaneMatchReview(A.ctx, [est], "2026-09-30")).toConfirm.some((t) => t.recordId === rec.id)).toBe(
      true,
    );
    // Droits : rôle sans gestion du budget refusé ; facture d'un autre établissement refusée ; organisation étrangère refusée.
    const reader: AccessContext = { ...A.ctx, role: "staff" };
    await expect(
      decidePennylaneMatch(reader, { recordId: rec.id, purchaseInvoiceId: alt.id, decision: "same" }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    const co2 = (await createCompany(A.ctx, { legalName: "Jumelles Lyon SAS" })).id;
    const est2 = (await createEstablishment(A.ctx, { companyId: co2, name: "Jumelles Lyon" })).id;
    const other = await createInvoice(A.ctx, {
      establishmentId: est2,
      supplierId: sup,
      invoiceNumber: "FR-2",
      invoiceDate: "2026-09-10",
      lines: [
        {
          label: "Fromage",
          category: "food",
          quantity: "1",
          unit: "pièce",
          unitPriceHt: "300.00",
          vatRate: "5.5",
          trackPrice: false,
        },
      ],
    });
    await expect(
      decidePennylaneMatch(A.ctx, { recordId: rec.id, purchaseInvoiceId: other.id, decision: "same" }),
    ).rejects.toBeInstanceOf(PennylaneMatchError);
    // C19-214 : facture ALTAIR annulée entre-temps (page restée ouverte) : la décision n'est pas enregistrée.
    const annulee = await altairInvoice(sup, "FR-ANN", "2026-09-10", "food", "300.00");
    await cancelInvoice(A.ctx, { id: annulee.id, reason: "essai" });
    await expect(
      decidePennylaneMatch(A.ctx, { recordId: rec.id, purchaseInvoiceId: annulee.id, decision: "same" }),
    ).rejects.toBeInstanceOf(PennylaneMatchError);
    const B = await makeTenant("Etranger");
    await expect(
      decidePennylaneMatch(B.ctx, { recordId: rec.id, purchaseInvoiceId: alt.id, decision: "same" }),
    ).rejects.toBeInstanceOf(PennylaneMatchError);
  });

  it("NEW-006 : relevé mensuel « à confirmer » avec livraisons, total et écart ; « même pièce » enregistre toutes les livraisons", async () => {
    const sup = (await createSupplier(A.ctx, { name: "Boucherie Lenoir" })).id;
    const d1 = await altairInvoice(sup, "BL-1", "2026-10-05", "food", "410.00");
    const d2 = await altairInvoice(sup, "BL-2", "2026-10-14", "food", "395.50");
    const d3 = await altairInvoice(sup, "BL-3", "2026-10-24", "food", "420.00");
    const rec = await pennylaneInvoice({
      number: "REL-10",
      thirdParty: "Boucherie Lenoir",
      date: "2026-10-31",
      ht: "1225.50",
      label: "Food",
    });
    const oct = { from: "2026-10-01", to: "2026-10-31" };
    const cogs = async () => Money.of((await getOperatingResult(A.ctx, [est], oct)).costOfGoods.value!).toFixed();
    // Somme exacte : pas d'exclusion d'office, la pièce attend une décision (et n'est pas comptée en attendant).
    const item = (await pennylaneMatchReview(A.ctx, [est], "2026-10-31")).toConfirm.find((t) => t.recordId === rec.id)!;
    expect(item.statement).toEqual({
      deliveries: [d1, d2, d3].map((d) => expect.objectContaining({ invoiceId: d.id })),
      totalHt: "1225.50",
      gapHt: "0.00",
    });
    expect(await cogs()).toBe("1225.50");
    // Livraisons couvertes contrôlées : liste qui n'inclut pas la facture désignée, ou facture d'une autre organisation : refus.
    await expect(
      decidePennylaneMatch(A.ctx, {
        recordId: rec.id,
        purchaseInvoiceId: d1.id,
        decision: "same",
        coveredInvoiceIds: [d2.id, d3.id],
      }),
    ).rejects.toBeInstanceOf(PennylaneMatchError);
    await expect(
      decidePennylaneMatch(A.ctx, {
        recordId: rec.id,
        purchaseInvoiceId: d1.id,
        decision: "same",
        coveredInvoiceIds: [d1.id, d2.id, "00000000-0000-4000-8000-000000000000"],
      }),
    ).rejects.toBeInstanceOf(PennylaneMatchError);
    // Identifiants en majuscules : acceptés et appliqués (ramenés en minuscules).
    await decidePennylaneMatch(A.ctx, {
      recordId: rec.id,
      purchaseInvoiceId: d1.id.toUpperCase(),
      decision: "same",
      coveredInvoiceIds: [d1.id, d2.id, d3.id].map((x) => x.toUpperCase()),
    });
    const [row] = await db
      .select()
      .from(schema.pennylaneMatchDecisions)
      .where(eq(schema.pennylaneMatchDecisions.pennylaneRecordId, rec.id));
    expect(row!.coveredInvoiceIds).toEqual([d1.id, d2.id, d3.id]);
    expect(await cogs()).toBe("1225.50");
    // Une nouvelle pièce Pennylane identique à la 2e livraison ne la retrouve plus : elle est comptée.
    await pennylaneInvoice({
      number: "F-77",
      thirdParty: "Boucherie Lenoir",
      date: "2026-10-14",
      ht: "395.50",
      label: "Food",
    });
    expect(await cogs()).toBe("1621.00");
    const decided = (await pennylaneMatchReview(A.ctx, [est], "2026-10-31")).decided.find(
      (d) => d.recordId === rec.id,
    )!;
    expect(decided).toMatchObject({ coveredCount: 3, stale: false });
    const revue = await pennylaneMatchReview(A.ctx, [est], "2026-10-31");
    expect(revue.decidedCount).toBe(revue.decided.length);
    // Une livraison couverte annulée dans ALTAIR : décision caduque, le relevé revient « à confirmer », jamais compté en entier.
    await cancelInvoice(A.ctx, { id: d3.id, reason: "Saisie en double" });
    const after = await pennylaneMatchReview(A.ctx, [est], "2026-10-31");
    expect(after.toConfirm.find((t) => t.recordId === rec.id)).toMatchObject({ staleDecision: true });
    expect(after.decided.find((d) => d.recordId === rec.id)).toMatchObject({ stale: true });
    expect(await cogs()).toBe("1201.00"); // 410 + 395,50 (ALTAIR) + 395,50 (F-77), le relevé n'est pas compté
  });
});
