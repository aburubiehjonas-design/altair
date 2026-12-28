import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Client } from "pg";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { importSalesFile } from "@/lib/services/finance/sales";
import {
  createInventory,
  getInventory,
  listItems,
  saveInventoryCounts,
  validateInventory,
} from "@/lib/services/purchasing/stock";
import { fillProductZones } from "@/lib/services/purchasing/products";
import { theoreticalGap } from "@/lib/services/purchasing/theoretical-stock";
import { foodCostReport } from "@/lib/services/purchasing/food-cost";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, farine: string, vin: string, invA: string, invB: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Matiere");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Matière SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Matière Paris" })).id;
  const sup = (await createSupplier(A.ctx, { name: "Grossiste" })).id;
  await createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: sup,
    invoiceNumber: "F1",
    invoiceDate: "2026-10-28",
    lines: [
      {
        label: "Farine",
        category: "food",
        quantity: "25",
        unit: "kg",
        unitPriceHt: "1.20",
        vatRate: "5,5",
        trackPrice: true,
      },
      {
        label: "Vin rouge",
        category: "beverage",
        quantity: "12",
        unit: "bouteille",
        unitPriceHt: "5.00",
        vatRate: "20",
        trackPrice: true,
      },
    ],
  });
  const items = await listItems(A.ctx);
  farine = items.find((i) => i.name === "Farine")!.id;
  vin = items.find((i) => i.name === "Vin rouge")!.id;
  invA = (await createInventory(A.ctx, { establishmentId: est, countDate: "2026-10-31" })).id;
  await saveInventoryCounts(A.ctx, invA, [
    { itemId: farine, quantity: "20" },
    { itemId: vin, quantity: "12" },
  ]);
  await validateInventory(A.ctx, invA);
  invB = (await createInventory(A.ctx, { establishmentId: est, countDate: "2026-11-30", label: "Fin novembre" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("Inventaire par zone (v0.393)", () => {
  it("range un produit dans une zone (audit), refuse un autre restaurant", async () => {
    expect(await fillProductZones(A.ctx, [farine], "  Réserve ")).toBe(1);
    // Déjà rangée : la farine ne bouge pas, seul le vin est rangé (en un seul envoi).
    expect(await fillProductZones(A.ctx, [farine, vin, vin, "pas-un-id"], "Cave")).toBe(1);
    expect(await fillProductZones(A.ctx, [vin], "  ")).toBe(0);
    const audits = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "product.update"), eq(schema.auditLog.entityId, farine)));
    expect(audits.at(-1)!.after).toMatchObject({ storageZone: "Réserve" });
    expect(await fillProductZones(B.ctx, [farine, vin], "Bar")).toBe(0);
    await expect(
      fillProductZones({ ...A.ctx, role: "viewer" } as AccessContext, [farine], "Bar"),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
  });

  it("deux personnes comptent deux zones : chaque enregistrement garde le comptage de l'autre", async () => {
    expect(
      await saveInventoryCounts(A.ctx, invB, [{ itemId: farine, quantity: "15" }], undefined, { merge: true }),
    ).toBe(1);
    expect(await saveInventoryCounts(A.ctx, invB, [{ itemId: vin, quantity: "10" }], undefined, { merge: true })).toBe(
      2,
    );
    // Vider une case touchée la retire, sans toucher l'autre zone.
    expect(await saveInventoryCounts(A.ctx, invB, [{ itemId: vin, quantity: "" }], undefined, { merge: true })).toBe(1);
    expect(await saveInventoryCounts(A.ctx, invB, [{ itemId: vin, quantity: "10" }], undefined, { merge: true })).toBe(
      2,
    );
    const inv = await getInventory(A.ctx, invB);
    expect(inv!.lines.map((l) => [l.name, l.line.quantity, l.zone]).sort()).toEqual([
      ["Farine", "15.0000", "Réserve"],
      ["Vin rouge", "10.0000", "Cave"],
    ]);
  });
});

describe("Ratio matière (v0.393)", () => {
  it("sans ventes : consommation réelle juste, chiffre d'affaires et ratio « Donnée manquante » (jamais 0)", async () => {
    await validateInventory(A.ctx, invB);
    const queries = vi.spyOn(Client.prototype, "query");
    const r = await foodCostReport(A.ctx, invA, invB);
    // Les lignes de chaque inventaire sont lues une fois, pas une seconde fois pour les zones (C10-142).
    const text = (q: unknown) => (typeof q === "string" ? q : ((q as { text?: string })?.text ?? ""));
    expect(queries.mock.calls.filter(([q]) => text(q).includes('from "inventory_lines"'))).toHaveLength(2);
    queries.mockRestore();
    // Farine 5 kg × 1,20 = 6,00 ; vin 2 × 5,00 = 10,00.
    expect(r.figures.actual.value).toBe("16.00");
    expect(r.figures.food.value).toBe("6.00");
    expect(r.figures.drinks.value).toBe("10.00");
    expect(r.figures.revenue).toMatchObject({ value: null, status: "missing" });
    expect(r.figures.actualRatio).toMatchObject({ value: null, status: "missing" });
    expect(r.figures.revenue!.warnings.join(" ")).toMatch(/Cashpad/);
    expect(r.stock.closing.value!.toFixed()).toBe("68.00");
    expect(r.stock.closing.zones.map((z) => [z.zone, z.value?.toFixed()])).toEqual([
      ["Réserve", "18.00"],
      ["Cave", "50.00"],
    ]);
    expect(r.stock.opening.zones.map((z) => [z.zone, z.value?.toFixed()])).toEqual([
      ["Réserve", "24.00"],
      ["Cave", "60.00"],
    ]);
  });

  it("avec les ventes de caisse : ratio réel = consommation ÷ CA HT, jours sans vente signalés", async () => {
    const sales =
      [
        "type_ligne;date;heure;reference;ligne;produit;quantite;montant_ttc;taux_tva",
        "article;2026-11-02;12:00;T-1;1;Plat;10;88,00;10",
      ].join("\n") + "\n"; // HT 80
    const imp = await importSalesFile(A.ctx, {
      establishmentId: est,
      fileName: "ventes.csv",
      content: sales,
      today: "2026-12-01",
      format: "v2",
    });
    if (!imp.ok) throw new Error(JSON.stringify(imp.errors));
    const r = await foodCostReport(A.ctx, invA, invB);
    expect(r.figures.revenue!.value).toBe("80.00");
    expect(r.figures.actualRatio.value).toBe("20.0"); // 16 ÷ 80
    expect(r.figures.actualRatio.reliability).toBe("low"); // 1 jour de ventes sur 30
    expect(r.figures.revenue!.warnings.join(" ")).toMatch(/1 jour sur 30/);
    // Aucune vente reliée à une fiche : théorique non mesurable.
    expect(r.figures.theoreticalRatio.value).toBeNull();
  });

  it("sans droit de voir les ventes : pas de chiffre d'affaires lu ni de ratio ; autre restaurant refusé", async () => {
    const chef = { ...A.ctx, role: "chef" } as AccessContext;
    const r = await foodCostReport(chef, invA, invB);
    expect(r.sales).toBeNull();
    expect(r.figures.revenue).toBeNull();
    expect(r.figures.actualRatio.value).toBeNull();
    expect(r.figures.actual.value).toBe("16.00");
    await expect(foodCostReport(B.ctx, invA, invB)).rejects.toThrow();
  });

  it("inventaire de fin partiel : la rotation est inconnue, comme les autres totaux (C03-296)", async () => {
    expect((await theoreticalGap(A.ctx, invA, invB)).rotation.figure.value).not.toBeNull();
    await createInvoice(A.ctx, {
      establishmentId: est,
      supplierId: (await createSupplier(A.ctx, { name: "Salines" })).id,
      invoiceNumber: "F2",
      invoiceDate: "2026-12-02",
      lines: [
        {
          label: "Sel",
          category: "food",
          quantity: "3",
          unit: "kg",
          unitPriceHt: "1.00",
          vatRate: "5,5",
          trackPrice: true,
        },
      ],
    });
    const sel = (await listItems(A.ctx)).find((i) => i.name === "Sel")!.id;
    const invC = (await createInventory(A.ctx, { establishmentId: est, countDate: "2026-12-10" })).id;
    await saveInventoryCounts(A.ctx, invC, [{ itemId: sel, quantity: "3" }]); // ni farine ni vin
    await validateInventory(A.ctx, invC);
    const { rotation } = await theoreticalGap(A.ctx, invB, invC);
    expect(rotation.figure).toMatchObject({ value: null, status: "missing", reliability: "none" });
    expect(rotation.figure.warnings.join(" ")).toContain(
      "2 produits comptés à l'inventaire de début mais laissés vides",
    );
  });
});
