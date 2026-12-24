import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { SharedSettingError, coversAllEstablishments } from "@/lib/services/core/scope";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier, setSupplierArchived } from "@/lib/services/purchasing/purchases";
import {
  getPaymentNoticeSettings,
  setPaymentNoticesEnabled,
  setSupplierPaymentNotice,
} from "@/lib/services/purchasing/supplier-payment-notices";
import { deleteProduct } from "@/lib/services/purchasing/products";
import { archiveSupplierOffers } from "@/lib/services/purchasing/supplier-offers";
import { deleteFamily } from "@/lib/services/purchasing/purchase-families";
import { NO_FAMILY } from "@/lib/purchasing/family-settings";
import { addRule, removeRule } from "@/lib/services/finance/bank";
import { deleteImportProfile } from "@/lib/services/finance/sales-import-profiles";
import { holdRecord, releaseHold, retentionOverview, upcomingRecords } from "@/lib/services/compliance/retention";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * Ce qui sert à tous les établissements d'un compte n'est changé que par quelqu'un qui les voit tous (audit 360°,
 * chantier 13, tour 2 : C13-015 à C13-017). Données fictives uniquement.
 */
let A: Awaited<ReturnType<typeof makeTenant>>;
let limited: AccessContext, covering: AccessContext;
let supplier: string, employee: string;
const NOW = new Date("2030-06-15T03:00:00Z");
const supplierRow = async () => (await db.select().from(schema.suppliers).where(eq(schema.suppliers.id, supplier)))[0]!;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Partage");
  const companyId = (await createCompany(A.ctx, { legalName: "Partage SAS" })).id;
  const one = (await createEstablishment(A.ctx, { companyId, name: "Brasserie Essai" })).id;
  const two = (await createEstablishment(A.ctx, { companyId, name: "Café Essai" })).id;
  limited = { ...A.ctx, role: "director", establishmentIds: [one] };
  covering = { ...A.ctx, role: "director", establishmentIds: [one, two] };
  supplier = (await createSupplier(A.ctx, { name: "Fournisseur Essai" })).id;
  // Ancienne salariée de l'autre établissement, dont l'identité arrive au bout de sa durée de conservation.
  const { rows } = await pool.query(
    `INSERT INTO employees (organization_id, establishment_id, team, registry_number, first_name, birth_name, last_name, archived_at)
     VALUES ($1, $2, 'Salle', 1, 'Zoé', 'Fictive', 'Fictive', $3) RETURNING id`,
    [A.ctx.organizationId, two, new Date(NOW.getTime() - 6 * 365 * 86_400_000)],
  );
  employee = rows[0].id;
});
afterAll(async () => {
  await pool.end();
});

describe("réglages partagés par tous les établissements", () => {
  it("un accès limité qui couvre tous les établissements garde tous ses gestes", async () => {
    expect(await coversAllEstablishments(A.ctx)).toBe(true);
    expect(await coversAllEstablishments(covering)).toBe(true);
    expect(await coversAllEstablishments(limited)).toBe(false);
    expect(await coversAllEstablishments({ ...limited, establishmentIds: [] })).toBe(false);
  });

  it("e-mails de paiement aux fournisseurs : ni allumés, ni coupés, ni réglés par une personne limitée", async () => {
    await expect(setPaymentNoticesEnabled(limited, true)).rejects.toThrow(SharedSettingError);
    expect((await getPaymentNoticeSettings(A.ctx)).enabled).toBe(false);
    const before = (await supplierRow()).paymentNoticeEnabled;
    await expect(setSupplierPaymentNotice(limited, supplier, !before)).rejects.toThrow(SharedSettingError);
    expect((await supplierRow()).paymentNoticeEnabled).toBe(before);

    await setPaymentNoticesEnabled(covering, true);
    expect((await getPaymentNoticeSettings(A.ctx)).enabled).toBe(true);
    await setSupplierPaymentNotice(covering, supplier, !before);
    expect((await supplierRow()).paymentNoticeEnabled).toBe(!before);
  });

  it("archiver un fournisseur suit la même règle que le supprimer", async () => {
    await expect(setSupplierArchived(limited, supplier, true)).rejects.toThrow(/tous vos établissements/);
    expect((await supplierRow()).archivedAt).toBeNull();
    await setSupplierArchived(covering, supplier, true);
    expect((await supplierRow()).archivedAt).not.toBeNull();
    await expect(setSupplierArchived(limited, supplier, false)).rejects.toThrow(SharedSettingError);
  });

  it("catalogue commun : ni mercuriale entière, ni produit, ni catégorie supprimés par une personne limitée", async () => {
    const other = (await createSupplier(A.ctx, { name: "Autre fournisseur" })).id;
    const [item] = await db
      .insert(schema.purchaseItems)
      .values({
        organizationId: A.ctx.organizationId,
        name: "Tomate essai",
        unit: "kg",
        category: "food",
        family: "Légumes",
      })
      .returning();
    await expect(archiveSupplierOffers(limited, other)).rejects.toThrow(SharedSettingError);
    await expect(deleteProduct(limited, item!.id)).rejects.toThrow(SharedSettingError);
    await expect(deleteFamily(limited, { family: "Légumes", to: NO_FAMILY })).rejects.toThrow(SharedSettingError);
    const read = async () =>
      (await db.select().from(schema.purchaseItems).where(eq(schema.purchaseItems.id, item!.id)))[0]!;
    expect(await read()).toMatchObject({ archivedAt: null, family: "Légumes" });

    await deleteFamily(covering, { family: "Légumes", to: NO_FAMILY });
    expect((await read()).family).toBeNull();
    await deleteProduct(covering, item!.id);
    expect((await read()).archivedAt).not.toBeNull();
  });

  it("règles de banque : une personne limitée en ajoute, mais ne change ni ne retire celles des autres", async () => {
    const { rule } = await addRule(A.ctx, { keyword: "EDF", direction: "out", category: "energie" });
    await expect(addRule(limited, { keyword: "edf", direction: "out", category: "loyer" })).rejects.toThrow(
      SharedSettingError,
    );
    await expect(removeRule(limited, rule.id)).rejects.toThrow(SharedSettingError);
    const [kept] = await db.select().from(schema.bankRules).where(eq(schema.bankRules.id, rule.id));
    expect(kept!.category).toBe("energie");

    // Même règle confirmée, ou règle nouvelle : acceptées.
    await addRule(limited, { keyword: "EDF", direction: "out", category: "energie" });
    const added = await addRule(limited, { keyword: "BAILLEUR", direction: "out", category: "loyer" });
    expect(added.rule.category).toBe("loyer");
    await removeRule(covering, rule.id);
  });

  it("modèle d'import des ventes : gardé pour les autres établissements", async () => {
    const [p] = await db
      .insert(schema.salesImportProfiles)
      .values({
        organizationId: A.ctx.organizationId,
        name: "Caisse essai",
        headerSignature: "essai",
        headers: ["Date", "CA"],
        createdBy: A.userId,
        mapping: {} as never,
      })
      .returning();
    await expect(deleteImportProfile(limited, p!.id)).rejects.toThrow(SharedSettingError);
    await deleteImportProfile(covering, p!.id);
    expect(await db.select().from(schema.salesImportProfiles)).toHaveLength(0);
  });

  it("durées de conservation : aucun nom ni motif d'un autre établissement, aucune fiche gardée ou relâchée", async () => {
    const key = "salarie_identite" as const;
    expect((await upcomingRecords(covering, key, NOW)).map((r) => r.id)).toEqual([employee]);
    expect(await upcomingRecords(limited, key, NOW)).toEqual([]);

    const input = { ruleKey: key, entityId: employee, reason: "Motif confidentiel fictif" };
    await expect(holdRecord(limited, input, NOW)).rejects.toThrow(PermissionDeniedError);
    const hold = (await holdRecord(covering, input, NOW))!;
    const seen = await retentionOverview(limited, NOW);
    expect(JSON.stringify(seen)).not.toContain("confidentiel");
    expect(seen).toMatchObject({ wholeAccount: false, canManage: false });
    expect(seen.rules.length).toBeGreaterThan(0);
    await expect(releaseHold(limited, hold.id)).rejects.toThrow(PermissionDeniedError);

    expect(JSON.stringify(await retentionOverview(covering, NOW))).toContain("confidentiel");
    await releaseHold(covering, hold.id);
  });
});
