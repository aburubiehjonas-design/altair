import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { runPriceRiseNotices } from "@/lib/services/purchasing/price-rise-notices";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { saveOffer } from "@/lib/services/purchasing/supplier-offers";
import { saveRecipe } from "@/lib/services/purchasing/recipes";
import { alertingPriceRises, priceRiseAlerts, priceRiseRecipes } from "@/lib/services/purchasing/price-rise-alerts";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { accesArrete, makeTenant, resetTestDatabase } from "./helpers";
import { aLaDate } from "../aides/horloge";

aLaDate("2026-12-28T11:00:00Z");

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
const TODAY = "2026-11-28";
const line = (label: string, price: string) => ({
  label,
  category: "food" as const,
  quantity: "10",
  unit: "kg" as const,
  unitPriceHt: price,
  vatRate: "5,5",
  trackPrice: true,
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Hausses");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Hausses SAS" });
  const est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  const maree = (await createSupplier(A.ctx, { name: "Marée", contactName: "Paul", email: "paul@maree.example" })).id;
  const ocean = (await createSupplier(A.ctx, { name: "Océan" })).id;
  const saumon = (await createProduct(A.ctx, { name: "Saumon", unit: "kg", category: "food" })).id;
  const beurre = (await createProduct(A.ctx, { name: "Beurre", unit: "kg", category: "food" })).id;
  await createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: maree,
    invoiceNumber: "S1",
    invoiceDate: "2026-11-01",
    lines: [line("Saumon", "20.00"), line("Beurre", "8.00")],
  });
  // Offre concurrente datée avant la dernière facture : le prix actuel reste celui de la facture.
  await saveOffer(A.ctx, {
    itemId: saumon,
    supplierId: ocean,
    priceHt: "22",
    contentQuantity: "1",
    contentUnit: "kg",
    priceDate: "2026-11-10",
  });
  await createInvoice(A.ctx, {
    establishmentId: est,
    supplierId: maree,
    invoiceNumber: "S2",
    invoiceDate: "2026-11-20",
    lines: [line("Saumon", "26.00")],
  }); // +30 %
  await saveRecipe(A.ctx, null, {
    name: "Pavé de saumon",
    course: "plat",
    portions: "1",
    sellingPriceTtc: "22",
    vatRate: "0.10",
    lines: [
      { itemId: saumon, quantity: "0,2", unit: "kg" },
      { itemId: beurre, quantity: "0,01", unit: "kg" },
    ],
  });
  await saveRecipe(A.ctx, null, {
    name: "Rillettes de saumon",
    course: "entree",
    portions: "5",
    lines: [{ itemId: saumon, quantity: "0,5", unit: "kg" }],
  });
  await saveRecipe(A.ctx, null, {
    name: "Beurre blanc",
    course: "plat",
    portions: "4",
    sellingPriceTtc: "4",
    vatRate: "0.10",
    lines: [{ itemId: beurre, quantity: "0,1", unit: "kg" }],
  });
});
afterAll(async () => {
  await pool.end();
});

describe("Alertes de hausse de prix (lot Achats 5)", () => {
  it("hausse payée au-delà du seuil : annoncée une fois, aux personnes des achats (C16-117)", async () => {
    const N = schema.notifications;
    const bell = () =>
      db
        .select()
        .from(N)
        .where(and(eq(N.kind, "hausse_prix"), isNull(N.readAt)));
    const run = (day: string) => runPriceRiseNotices(new Date(`${day}T09:00:00Z`), { force: true });
    expect(await runPriceRiseNotices(new Date("2026-11-28T03:00:00Z"), { hour: 4 })).toBe(0);
    await db.update(schema.organizations).set({ modulePacks: ["haccp"] });
    expect(await run(TODAY)).toBe(0);
    await db.update(schema.organizations).set({ modulePacks: ["haccp", "achats"] });
    const sansForcer = () => runPriceRiseNotices(new Date(`${TODAY}T09:00:00Z`));
    // Accès arrêté : rien n'est contrôlé, et le jour n'est pas compté comme déjà fait à la réouverture (C16-169).
    await accesArrete(A.org.id, true);
    expect(await sansForcer()).toBe(0);
    await accesArrete(A.org.id, false);
    const both = await Promise.all([sansForcer(), sansForcer()]);
    expect(both[0]! + both[1]!).toBe(1);
    const list = await bell();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      organizationId: A.org.id,
      title: "Prix en hausse : Saumon +30 %",
      href: "/achats/prix/hausses",
    });
    // Même produit la semaine suivante : silence.
    expect(await run("2026-11-29")).toBe(0);
    expect(await run("2026-12-05")).toBe(0);
    expect(await bell()).toHaveLength(1);
  });

  it("chiffre le surcoût annuel, les plats touchés, le fournisseur moins cher et prépare un brouillon", async () => {
    const { alerts, total } = await priceRiseAlerts(A.ctx, TODAY);
    // L'accueil ne lit que la liste : mêmes produits, même ordre (C10-056).
    expect((await alertingPriceRises(A.ctx, TODAY)).rising.map((r) => r.item.id)).toEqual(
      alerts.map((a) => a.row.item.id),
    );
    expect(alerts.map((a) => a.row.item.name)).toEqual(["Saumon"]);
    const a = alerts[0]!;
    expect(a.row.impact.value).toBe("120.00"); // (26 − 20) × 20 kg
    expect(total).toMatchObject({ value: "120.00", status: "estimated" });

    // Plat d'abord ; la fiche sans saumon n'apparaît pas.
    expect(a.recipes!.map((r) => r.name)).toEqual(["Pavé de saumon", "Rillettes de saumon"]);
    const pave = a.recipes![0]!;
    expect(pave.isDish).toBe(true);
    expect(pave.impact.costBefore.toFixed()).toBe("4.08");
    expect(pave.impact.costAfter.toFixed()).toBe("5.28");
    expect(pave.impact.extraPerPortion.toFixed()).toBe("1.20");
    expect(pave.impact.marginBefore!.toFixed()).toBe("15.92"); // 20 HT − 4,08
    expect(pave.impact.marginAfter!.toFixed()).toBe("14.72");
    const rill = a.recipes![1]!;
    expect(rill).toMatchObject({ isDish: false });
    expect(rill.impact.marginBefore).toBeNull();
    expect(rill.impact.extraPerPortion.toFixed()).toBe("0.60"); // 0,1 kg × 6 €

    expect(a.cheaper).toMatchObject({ supplierName: "Océan" });
    expect(a.cheaper!.normalized.toString()).toBe("22");
    expect(a.cheaper!.gapPct.toString()).toBe("-15.4");
    expect(a.cheaper!.saving.value).toBe("80.00"); // (26 − 22) × 20 kg

    // Brouillon jamais envoyé : adresse et texte pour la messagerie de la personne.
    expect(a.draft).toMatchObject({
      to: "paul@maree.example",
      supplierName: "Marée",
      subject: "Saumon : évolution de votre tarif",
    });
    expect(a.draft.text).toContain("Bonjour Paul,");
    expect(a.draft.text).toContain(
      "est passé de 20,00 € HT / kg (01/11/2026) à 26,00 € HT / kg (20/11/2026), soit une hausse de 30 %.",
    );
    expect(a.draft.text).toContain("offre équivalente à 22,00 € HT");
    expect(a.draft.text).not.toContain("Océan"); // le concurrent n'est jamais nommé
  });

  it("autre fournisseur, plus cher : jamais accusé d'avoir augmenté son prix (C03-148)", async () => {
    const T = await makeTenant("Changement");
    const co = await createCompany(T.ctx, { legalName: "Changement SAS" });
    const e = (await createEstablishment(T.ctx, { companyId: co.id, name: "Le Midi" })).id;
    const a = (await createSupplier(T.ctx, { name: "Maraîcher Martin" })).id;
    const b = (await createSupplier(T.ctx, { name: "Primeurs Dubois" })).id;
    await createProduct(T.ctx, { name: "Poireau", unit: "kg", category: "food" });
    for (const [supplierId, invoiceNumber, invoiceDate, price] of [
      [a, "C1", "2026-11-01", "2.00"],
      [b, "C2", "2026-11-20", "3.00"],
    ] as const)
      await createInvoice(T.ctx, {
        establishmentId: e,
        supplierId,
        invoiceNumber,
        invoiceDate,
        lines: [line("Poireau", price)],
      });
    const [x] = (await priceRiseAlerts(T.ctx, TODAY)).alerts;
    expect(x!.previousSupplier).toBe("Maraîcher Martin");
    expect(x!.draft.supplierName).toBe("Primeurs Dubois");
    expect(x!.draft.subject).toBe("Poireau : demande de proposition tarifaire");
    expect(x!.draft.text).toContain("Votre prix pour « Poireau » est de 3,00 € HT / kg (20/11/2026).");
    expect(x!.draft.text).toContain("Notre précédent prix d'achat était de 2,00 € HT / kg (01/11/2026).");
    expect(x!.draft.text).not.toMatch(/hausse|est passé|ancien tarif|nous vous en achetons|Martin/i);
  });

  it("lecture légère de Mon argent : mêmes produits, mêmes fiches, mêmes montants (C10-081)", async () => {
    const { alerts } = await priceRiseAlerts(A.ctx, TODAY);
    const light = await priceRiseRecipes(A.ctx, TODAY);
    expect(alerts.some((a) => a.recipes?.length)).toBe(true);
    // Seule l'heure du calcul diffère d'une lecture à l'autre.
    const text = (v: unknown) => JSON.stringify(v, (k, x) => (k === "computedAt" ? null : x));
    expect(text(light)).toBe(text(alerts.map(({ row, recipes }) => ({ row, recipes }))));
    await expect(priceRiseRecipes({ ...A.ctx, role: "staff" }, TODAY)).rejects.toThrow(PermissionDeniedError);
    expect(await priceRiseRecipes(B.ctx, TODAY)).toEqual([]);
  });

  it("droits et isolation", async () => {
    await expect(priceRiseAlerts({ ...A.ctx, role: "staff" }, TODAY)).rejects.toThrow(PermissionDeniedError);
    const other = await priceRiseAlerts(B.ctx, TODAY);
    expect(other.alerts).toEqual([]);
    expect(other.total.value).toBeNull();
  });
});
