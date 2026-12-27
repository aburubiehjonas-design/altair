import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { SharedSettingError, coversAllEstablishments, coversCompany } from "@/lib/services/core/scope";
import { createCompany, createEstablishment, updateCompany } from "@/lib/services/account/structure";
import { createSupplier, setSupplierArchived } from "@/lib/services/purchasing/purchases-fournisseurs";
import {
  getPaymentNoticeSettings,
  setPaymentNoticesEnabled,
  setSupplierPaymentNotice,
} from "@/lib/services/purchasing/supplier-payment-notices";
import { setModulePacks } from "@/lib/services/account/module-packs";
import { getValuationMethod, setValuationMethod } from "@/lib/services/purchasing/valuation";
import { disconnectMail, saveMailSettings, testMail } from "@/lib/services/core/mail";
import { recentMails, retryFailedMails } from "@/lib/services/core/mail-envoi";
import { removeAiKey } from "@/lib/services/steering/ai-budget";
import { setPennylaneCategorySpread, setPennylaneCategoryTarget } from "@/lib/services/finance/pennylane-categories";
import { deleteRecipeCategory, listRecipeCategories } from "@/lib/services/purchasing/recipe-categories";
import { setRecipeArchived } from "@/lib/services/purchasing/recipes";
import { deleteProduct, setProductArchived } from "@/lib/services/purchasing/products";
import {
  archiveOffer,
  archiveSupplierOffers,
  bulkOffers,
  replaceSupplierOffers,
  saveOffer,
} from "@/lib/services/purchasing/supplier-offers";
import { deleteFamily } from "@/lib/services/purchasing/purchase-families";
import { NO_FAMILY } from "@/lib/purchasing/family-settings";
import { addRule, removeRule } from "@/lib/services/finance/bank";
import { deleteImportProfile } from "@/lib/services/finance/sales-import-profiles";
import { holdRecord, releaseHold, retentionOverview, upcomingRecords } from "@/lib/services/compliance/retention";
import {
  deleteEmployerSignature,
  deleteEmployerStamp,
  getEmployer,
  saveEmployerInitials,
  updateEmployer,
} from "@/lib/services/team/hr-documents";
import { resetCorporateTaxSettings, saveCorporateTaxSettings } from "@/lib/services/finance/profit";
import { saveCalendarSettings } from "@/lib/services/finance/admin-calendar";
import { TRIGGERS } from "@/lib/automations/rules";
import { createRule, setPaused } from "@/lib/services/steering/automations";
import { resetTemplate, saveTemplate } from "@/lib/services/core/notification-modeles";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * Ce qui sert à tous les établissements d'un compte n'est changé que par quelqu'un qui les voit tous (audit 360°,
 * chantier 13, C13-015 à C13-018). Données fictives uniquement.
 */
let A: Awaited<ReturnType<typeof makeTenant>>;
let limited: AccessContext, covering: AccessContext;
let supplier: string, employee: string, company: string, first: string, second: string;
const NOW = new Date("2030-06-15T03:00:00Z");
const supplierRow = async () => (await db.select().from(schema.suppliers).where(eq(schema.suppliers.id, supplier)))[0]!;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Partage");
  const companyId = (await createCompany(A.ctx, { legalName: "Partage SAS" })).id;
  company = companyId;
  const one = (await createEstablishment(A.ctx, { companyId, name: "Brasserie Essai" })).id;
  const two = (await createEstablishment(A.ctx, { companyId, name: "Café Essai" })).id;
  first = one;
  second = two;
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

  it("catalogue commun : ni offre, ni produit archivé, ni fiche technique, ni catégorie de carte", async () => {
    const [item] = await db
      .insert(schema.purchaseItems)
      .values({ organizationId: A.ctx.organizationId, name: "Courgette essai", unit: "kg", category: "food" })
      .returning();
    const offer = await saveOffer(A.ctx, {
      supplierId: supplier,
      itemId: item!.id,
      contentQuantity: "1",
      contentUnit: "kg",
      priceHt: "2.50",
      priceDate: "2030-06-01",
    });
    const offerRow = async () =>
      (await db.select().from(schema.supplierOffers).where(eq(schema.supplierOffers.id, offer.id)))[0]!;
    await expect(setProductArchived(limited, item!.id, true)).rejects.toThrow(SharedSettingError);
    await expect(archiveOffer(limited, offer.id)).rejects.toThrow(SharedSettingError);
    await expect(bulkOffers(limited, [offer.id], { kind: "delete" })).rejects.toThrow(SharedSettingError);
    await expect(replaceSupplierOffers(limited, supplier, [])).rejects.toThrow(SharedSettingError);
    expect((await offerRow()).archivedAt).toBeNull();
    // Masquer reste possible : l'offre n'est pas perdue.
    expect((await bulkOffers(limited, [offer.id], { kind: "hide" })).offers).toBe(1);
    expect((await bulkOffers(covering, [offer.id], { kind: "delete" })).offers).toBe(1);

    const category = (await listRecipeCategories(A.ctx))[0]!;
    await expect(deleteRecipeCategory(limited, category.id)).rejects.toThrow(SharedSettingError);
    await expect(setRecipeArchived(limited, item!.id, true)).rejects.toThrow(SharedSettingError);
    expect((await listRecipeCategories(A.ctx)).some((c) => c.id === category.id)).toBe(true);
  });

  it("compte entier : modules, valorisation, boîte d'envoi, clé d'IA et catégories Pennylane", async () => {
    const boss: AccessContext = { ...limited, role: "owner" };
    await expect(setModulePacks(boss, ["haccp"])).rejects.toThrow(SharedSettingError);
    await expect(setValuationMethod(boss, "cump")).rejects.toThrow(SharedSettingError);
    await expect(disconnectMail(boss)).rejects.toThrow(SharedSettingError);
    await expect(testMail(boss)).rejects.toThrow(SharedSettingError);
    await expect(retryFailedMails(boss, null)).rejects.toThrow(SharedSettingError);
    await expect(
      saveMailSettings(boss, { address: "essai@gmail.com", senderName: "Essai", appPassword: "" }, "http://localhost"),
    ).rejects.toThrow(SharedSettingError);
    await expect(removeAiKey(boss)).rejects.toThrow(SharedSettingError);
    await expect(setPennylaneCategoryTarget(boss, { label: "Loyers", target: "none" })).rejects.toThrow(
      SharedSettingError,
    );
    await expect(setPennylaneCategorySpread(boss, { label: "Loyers", months: 3 })).rejects.toThrow(SharedSettingError);
    expect(await getValuationMethod(A.ctx)).not.toBe("cump");
    await setValuationMethod({ ...covering, role: "owner" }, "cump");
    expect(await getValuationMethod(A.ctx)).toBe("cump");
  });

  it("derniers e-mails : les destinataires des autres établissements ne sont pas listés", async () => {
    await db.insert(schema.emailOutbox).values({
      organizationId: A.ctx.organizationId,
      kind: "planning",
      toEmail: "zoe@exemple.test",
      subject: "Planning de Zoé",
      text: "Essai",
    });
    expect(await recentMails({ ...limited, role: "owner" })).toEqual([]);
    expect((await recentMails(A.ctx)).map((m) => m.to)).toEqual(["zoe@exemple.test"]);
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

  it("fiche de la société : ni identité, ni impôt, ni calendrier changés depuis un seul de ses établissements", async () => {
    // Les droits du propriétaire, sur un seul établissement : c'est bien la portée qui refuse, pas le rôle.
    const owner = { ...limited, role: "owner" as const };
    const ownerAll = { ...covering, role: "owner" as const };
    expect(await coversCompany(ownerAll, company)).toBe(true);
    expect(await coversCompany(owner, company)).toBe(false);
    const row = async () => (await db.select().from(schema.companies).where(eq(schema.companies.id, company)))[0]!;
    const before = await row();
    const tax = {
      companyId: company,
      reducedRateEligible: true,
      reducedRatePct: "15",
      reducedThreshold: "42500",
      normalRatePct: "25",
      sourceNote: "",
    };
    const calendar = { companyId: company, fiscalYearEndMonth: "12", corporateTax: "oui", dsnDay: "" } as const;
    await expect(updateCompany(owner, company, { legalName: "Autre nom" })).rejects.toThrow(SharedSettingError);
    await expect(saveCorporateTaxSettings(owner, tax)).rejects.toThrow(SharedSettingError);
    await expect(resetCorporateTaxSettings(owner, company)).rejects.toThrow(SharedSettingError);
    await expect(saveCalendarSettings(owner, calendar)).rejects.toThrow(SharedSettingError);
    expect(await row()).toEqual(before);

    await updateCompany(ownerAll, company, { legalName: "Partage Deux SAS" });
    await saveCorporateTaxSettings(ownerAll, tax);
    await saveCalendarSettings(ownerAll, calendar);
    expect(await row()).toMatchObject({ legalName: "Partage Deux SAS", calendarSettings: { corporateTax: true } });
    await resetCorporateTaxSettings(ownerAll, company);
  });

  it("employeur : une personne limitée corrige l'adresse de son établissement, jamais le signataire ni la signature", async () => {
    const full = {
      representativeName: "Alex Fictif",
      siret: "",
      apeCode: "",
      addressLine: "1 rue de l'Essai",
      postalCode: "75001",
      city: "Paris",
    };
    await updateEmployer(covering, first, full);
    const { employer } = await getEmployer(limited, first);
    const seen = { ...employer, addressLine: "2 rue de l'Essai", postalCode: "75002", city: "Paris" };
    const input = Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, v ?? ""])) as typeof full;
    await updateEmployer(limited, first, input);
    const after = await getEmployer(limited, first);
    expect(after.establishment).toMatchObject({ addressLine: "2 rue de l'Essai", postalCode: "75002" });
    await expect(updateEmployer(limited, first, { ...input, representativeName: "Un Autre" })).rejects.toThrow(
      SharedSettingError,
    );
    // C07-110 : la santé au travail et l'URSSAF sont celles du restaurant, les autres gardent les leurs.
    await updateEmployer(limited, first, { ...input, occupationalHealth: "Santé fictive", urssafNumber: "117" });
    expect((await getEmployer(limited, first)).employer).toMatchObject({
      representativeName: "Alex Fictif",
      occupationalHealth: "Santé fictive",
      urssafNumber: "117",
    });
    const sibling = (await getEmployer(covering, second)).employer;
    expect(sibling).toMatchObject({ representativeName: "Alex Fictif", occupationalHealth: null, urssafNumber: null });
    await expect(saveEmployerInitials(limited, first, "U.A.")).rejects.toThrow(SharedSettingError);
    await saveEmployerInitials(covering, first, "A.F.");
    await expect(deleteEmployerSignature(limited, first)).rejects.toThrow(SharedSettingError);
    await expect(deleteEmployerStamp(limited, first)).rejects.toThrow(SharedSettingError);
    const [marks] = await db.select().from(schema.employerSignatures);
    expect(marks).toMatchObject({ signerName: "Alex Fictif", initials: "A.F." });
  });

  it("automatisations et modèles de messages : l'arrêt général et les textes communs sont réservés", async () => {
    // Les droits du propriétaire, sur un seul établissement : c'est bien la portée qui refuse, pas le rôle.
    const owner = { ...limited, role: "owner" as const };
    const ownerAll = { ...covering, role: "owner" as const };
    const template = { category: "planning", channel: "email", subject: "x", body: "y" } as const;
    await expect(setPaused(owner, true, "Essai fictif")).rejects.toThrow(SharedSettingError);
    await expect(saveTemplate(owner, template)).rejects.toThrow(SharedSettingError);
    await expect(resetTemplate(owner, "planning", "email")).rejects.toThrow(SharedSettingError);
    const rule = { name: "Essai", trigger: TRIGGERS[0]!.code, recipientIds: [A.ctx.userId] };
    await expect(createRule(owner, rule)).rejects.toThrow(SharedSettingError);
    await setPaused(ownerAll, true, "Essai fictif");
    await setPaused(ownerAll, false, null);
  });
});
