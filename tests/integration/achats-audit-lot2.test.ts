import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { seal } from "@/lib/auth/secret-box";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { assertDeliveryDate } from "@/lib/services/purchasing/orders-lecture";
import { createOrder, saveOrderDraft, sendOrder } from "@/lib/services/purchasing/orders";
import { orderPdf } from "@/lib/services/purchasing/orders-envoi";
import { teamMailConfig } from "@/lib/services/core/mail";
import { createCreditRequest } from "@/lib/services/finance/credit-requests";
import { emailCreditRequest } from "@/lib/services/finance/credit-auto";
import { makeTenant, resetTestDatabase } from "./helpers";

// Lot 2 de l'audit Achats du 18/12/2026 (v0.588) : plus d'impasse ni de message trompeur. Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string, rythme: string, libre: string;
// Jeudi 17/12/2026 à 10 h, heure de Paris.
const NOW = new Date("2026-12-17T09:00:00Z");

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("LotDeux");
  const co = await createCompany(A.ctx, { legalName: "LotDeux SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Café" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie" })).id;
  // Livre le mardi et le vendredi, commande avant 11 h, un jour de délai.
  rythme = (await createSupplier(A.ctx, { name: "Marée", deliveryDays: [2, 5], orderCutoff: "11:00", leadTimeDays: 1 }))
    .id;
  libre = (await createSupplier(A.ctx, { name: "Épicerie", email: "e@epicerie.example" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("Date de livraison d'une commande faite à la main (AC-05)", () => {
  it("refuse une date passée et un jour sans livraison, en donnant la première date possible", async () => {
    await expect(assertDeliveryDate(A.ctx, libre, "2026-12-16", NOW)).rejects.toThrow(/passée/);
    await expect(assertDeliveryDate(A.ctx, rythme, "2026-12-19", NOW)).rejects.toThrow(
      /Marée ne peut pas livrer le samedi 19 décembre : première livraison possible le vendredi 18 décembre/,
    );
    await expect(assertDeliveryDate(A.ctx, rythme, "2026-12-18", NOW)).resolves.toBeUndefined();
    await expect(assertDeliveryDate(A.ctx, rythme, "2026-12-22", NOW)).resolves.toBeUndefined();
    // Après l'heure limite, vendredi n'est plus possible.
    await expect(assertDeliveryDate(A.ctx, rythme, "2026-12-18", new Date("2026-12-17T11:00:00Z"))).rejects.toThrow(
      /première livraison possible le mardi 22 décembre/,
    );
    // Fournisseur sans rythme : toute date à partir de demain.
    await expect(assertDeliveryDate(A.ctx, libre, "2026-12-18", NOW)).resolves.toBeUndefined();
    // Aucun fournisseur choisi : le champ est nommé, pas d'« erreur technique ».
    await expect(assertDeliveryDate(A.ctx, "", "2026-12-18", NOW)).rejects.toThrow(/Fournisseur obligatoire/);
  });
});

describe("Autre établissement (AC-04)", () => {
  it("le PDF d'une commande d'un autre établissement est un refus d'établissement (403), pas une panne", async () => {
    const p = (await createProduct(A.ctx, { name: "Riz", unit: "kg", category: "food" })).id;
    const o = (await createOrder(A.ctx, { establishmentId: est2, supplierId: libre, expectedDate: "2030-01-10" })).id;
    await saveOrderDraft(A.ctx, o, {
      expectedDate: "2030-01-10",
      lines: [{ itemId: p, amount: "1", unitPriceHt: "2" }],
    });
    await sendOrder(A.ctx, o);
    const gerant = { ...A.ctx, role: "manager" as const, establishmentIds: [est] };
    const err = await orderPdf(gerant, o, "LotDeux").catch((e) => e);
    expect(err).toBeInstanceOf(PermissionDeniedError);
    expect((err as PermissionDeniedError).permission).toBe("establishment");
  });
});

describe("Avoirs et demandes de prix par la boîte ALTAIR (AC-06)", () => {
  it("sans Gmail relié, la boîte d'équipe est celle d'ALTAIR (même règle que les commandes)", async () => {
    const P = await makeTenant("PlateformeLot2");
    await db.update(schema.organizations).set({ isTest: true }).where(eq(schema.organizations.id, P.org.id));
    await db.insert(schema.integrationConnections).values({
      organizationId: P.org.id,
      provider: "gmail",
      status: "connected",
      secretEnc: seal("abcdabcdabcdabcd"),
      publicConfig: { address: "envoi@altair.example", senderName: "ALTAIR", appUrl: "https://altair.example" },
    });
    await db
      .insert(schema.platformSettings)
      .values({ id: 1, mailOrganizationId: P.org.id })
      .onConflictDoUpdate({ target: schema.platformSettings.id, set: { mailOrganizationId: P.org.id } });
    expect((await teamMailConfig(A.org.id))?.via).toBe("plateforme");
    const beurre = (await createProduct(A.ctx, { name: "Beurre", unit: "kg", category: "food" })).id;
    const r = await createCreditRequest(A.ctx, {
      establishmentId: est,
      supplierId: libre,
      requestDate: "2026-12-05",
      lines: [
        {
          itemId: beurre,
          label: "Beurre",
          unit: "kg",
          reason: "erreur_prix",
          quantity: "2",
          unitPriceHt: "10",
          expectedUnitPriceHt: "8",
        },
      ],
    });
    expect(await emailCreditRequest(A.ctx, r.id, "LotDeux")).toMatchObject({ emailed: true });
  });
});
