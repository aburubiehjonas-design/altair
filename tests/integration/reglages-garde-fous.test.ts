import { updateEmployer } from "@/lib/services/team/hr-documents";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import {
  createCompany,
  createEstablishment,
  createHolding,
  sameSiretName,
  siretOtherCompany,
  updateCompany,
  updateEstablishment,
} from "@/lib/services/account/structure";
import { deleteCompany, previewCompanyDeletion } from "@/lib/services/account/company-deletion";
import {
  deleteEstablishment,
  isTransferBlocker,
  previewEstablishmentDeletion,
} from "@/lib/services/account/establishment-deletion";
import { createInvoice } from "@/lib/services/purchasing/purchases";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { createProduct } from "@/lib/services/purchasing/products";
import { cancelTransfer, createTransfer } from "@/lib/services/purchasing/stock-transfers";
import { makeTenant, markArchivesTaken, resetTestDatabase } from "./helpers";

// Audit 360° du 23/12/2026, chantier 07 (Réglages) : garde-fous des sociétés, participations et suppressions.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let one: string, two: string, sup: string, paris: string, lyon: string, beurre: string;
const SIREN = "552032534";
const SIRET = "55203253400646";

/** Un achat donne un coût au beurre dans ce restaurant (sans coût, un transfert est refusé). */
const buy = (establishmentId: string, invoiceNumber: string) =>
  createInvoice(A.ctx, {
    establishmentId,
    supplierId: sup,
    invoiceNumber,
    invoiceDate: "2026-11-01",
    lines: [
      {
        label: "Beurre",
        category: "food",
        quantity: "10",
        unit: "kg",
        unitPriceHt: "2.00",
        vatRate: "5,5",
        trackPrice: true,
      },
    ],
  });
const audits = async (entityId: string) =>
  (await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, entityId))).map((r) => r.action);
const limited = (ids: string[]): AccessContext => ({ ...A.ctx, role: "admin", establishmentIds: ids });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Reglages");
  B = await makeTenant("Voisin");
  one = (await createCompany(A.ctx, { legalName: "Une SAS", siren: SIREN })).id;
  two = (await createCompany(A.ctx, { legalName: "Deux SAS" })).id;
  paris = (await createEstablishment(A.ctx, { companyId: one, name: "Paris", siret: SIRET })).id;
  lyon = (await createEstablishment(A.ctx, { companyId: two, name: "Lyon" })).id;
  beurre = (await createProduct(A.ctx, { name: "Beurre", unit: "kg", category: "food" })).id;
  sup = (await createSupplier(A.ctx, { name: "Crèmerie" })).id;
  await buy(lyon, "L1");
  await markArchivesTaken();
});
afterAll(() => pool.end());

describe("C07-005 : SIREN et SIRET", () => {
  it("refuse une clé fausse et un SIREN déjà utilisé dans le compte, pas dans un autre", async () => {
    await expect(createCompany(A.ctx, { legalName: "Fausse", siren: "123456789" })).rejects.toThrow(/clé de contrôle/);
    await expect(createCompany(A.ctx, { legalName: "Copie", siren: "552 032 534" })).rejects.toThrow(/« Une SAS »/);
    await expect(updateCompany(A.ctx, two, { legalName: "Deux SAS", siren: SIREN })).rejects.toThrow(/« Une SAS »/);
    expect((await createCompany(B.ctx, { legalName: "Autre compte", siren: SIREN })).siren).toBe(SIREN);
  });
  it("une ancienne fiche au SIREN douteux reste modifiable", async () => {
    const c = await createCompany(A.ctx, { legalName: "Ancienne" });
    await db.update(schema.companies).set({ siren: "123456789" }).where(eq(schema.companies.id, c.id));
    const u = await updateCompany(A.ctx, c.id, { legalName: "Ancienne SARL", siren: "123456789" });
    expect(u.legalName).toBe("Ancienne SARL");
  });
  it("un SIRET partagé est signalé, jamais refusé", async () => {
    const bar = await createEstablishment(A.ctx, { companyId: one, name: "Bar", siret: SIRET });
    expect(await sameSiretName(A.ctx, bar)).toBe("Paris");
    const alone = await updateEstablishment(A.ctx, bar.id, { name: "Bar", siret: "" });
    expect(await sameSiretName(A.ctx, alone)).toBeNull();
    // Un accès limité n'apprend pas le nom d'un restaurant hors de son périmètre.
    expect(await sameSiretName(limited([lyon]), { id: lyon, siret: SIRET })).toBeNull();
  });
});

describe("C07-108 et C07-109 : TVA et SIRET cohérents avec la société", () => {
  it("refuse une clé de TVA fausse, garde une ancienne fiche modifiable", async () => {
    await expect(createCompany(A.ctx, { legalName: "TVA fausse", vatNumber: "FR45732829320" })).rejects.toThrow(/clé/);
    const c = await createCompany(A.ctx, { legalName: "TVA juste", vatNumber: "FR44732829320" });
    await expect(updateCompany(A.ctx, c.id, { legalName: "TVA juste", vatNumber: "FR45732829320" })).rejects.toThrow(
      /clé/,
    );
    await db.update(schema.companies).set({ vatNumber: "FR45732829320" }).where(eq(schema.companies.id, c.id));
    const u = await updateCompany(A.ctx, c.id, { legalName: "TVA ancienne", vatNumber: "FR45732829320" });
    expect(u.legalName).toBe("TVA ancienne");
  });
  it("un SIRET d'une autre société est signalé, jamais refusé", async () => {
    const e = await createEstablishment(A.ctx, { companyId: one, name: "Annexe", siret: "73282932000074" });
    expect(await siretOtherCompany(A.ctx, e)).toEqual({ legalName: "Une SAS", siren: SIREN });
    expect(await siretOtherCompany(A.ctx, { companyId: one, siret: SIRET })).toBeNull();
    expect(await siretOtherCompany(A.ctx, { companyId: two, siret: SIRET })).toBeNull();
    // Société d'un autre compte : rien n'est révélé.
    expect(await siretOtherCompany(B.ctx, e)).toBeNull();
    await db.delete(schema.establishments).where(eq(schema.establishments.id, e.id));
  });
});

describe("C07-112 : restaurant supprimé", () => {
  it("ses mentions employeur quittent la fiche de la société, celles des autres restent", async () => {
    const c = (await createCompany(A.ctx, { legalName: "Mentions SAS" })).id;
    const [gone, kept] = [
      (await createEstablishment(A.ctx, { companyId: c, name: "Parti" })).id,
      (await createEstablishment(A.ctx, { companyId: c, name: "Gardé" })).id,
    ];
    for (const id of [gone, kept])
      await updateEmployer(A.ctx, id, { representativeName: "Alex Fictif", occupationalHealth: `Santé ${id}` });
    await deleteEstablishment(A.ctx, { establishmentId: gone, confirmName: "Parti" });
    const [row] = await db.select().from(schema.companies).where(eq(schema.companies.id, c));
    expect(row!.hrSettings).toEqual({
      representativeName: "Alex Fictif",
      restaurants: { [kept]: { occupationalHealth: `Santé ${kept}` } },
    });
  });
});

describe("C07-006 : société holding modifiable", () => {
  it("se coche et se décoche ; absente de l'envoi, elle ne change pas", async () => {
    expect((await updateCompany(A.ctx, two, { legalName: "Deux SAS", isHolding: true })).isHolding).toBe(true);
    expect((await updateCompany(A.ctx, two, { legalName: "Deux SAS" })).isHolding).toBe(true);
    expect((await updateCompany(A.ctx, two, { legalName: "Deux SAS", isHolding: false })).isHolding).toBe(false);
    expect((await audits(two)).filter((a) => a === "company.update")).toHaveLength(3);
  });
});

describe("C07-002 et C07-003 : accès limité à certains restaurants", () => {
  it("ne crée ni société invisible, ni restaurant dans la société d'un autre", async () => {
    await expect(createCompany(limited([paris]), { legalName: "Invisible" })).rejects.toThrow(PermissionDeniedError);
    await expect(createEstablishment(limited([paris]), { companyId: two, name: "Intrus" })).rejects.toThrow(
      /introuvable/,
    );
    expect((await createEstablishment(limited([paris]), { companyId: one, name: "Paris 2" })).companyId).toBe(one);
  });
});

describe("C07-005 : participations", () => {
  it("refuse plus de 100 % au total et une boucle de contrôle ; deux envois simultanés ne passent pas à deux", async () => {
    const three = (await createCompany(A.ctx, { legalName: "Trois SAS" })).id;
    const four = (await createCompany(A.ctx, { legalName: "Quatre SAS" })).id;
    const r = await Promise.allSettled([
      createHolding(A.ctx, { parentCompanyId: one, childCompanyId: three, ownershipPct: "60" }),
      createHolding(A.ctx, { parentCompanyId: four, childCompanyId: three, ownershipPct: "60" }),
    ]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const [h] = await db.select().from(schema.companyHoldings).where(eq(schema.companyHoldings.childCompanyId, three));
    await expect(
      createHolding(A.ctx, { parentCompanyId: three, childCompanyId: h!.parentCompanyId, ownershipPct: "51" }),
    ).rejects.toThrow(/Boucle/);
  });
  it("deux participations croisées enregistrées à la même seconde : une seule passe", async () => {
    // Plusieurs paires à la fois : sans verrou commun, au moins une boucle s'enregistre.
    const pairs = await Promise.all(
      [1, 2, 3, 4].map(async (n) => [
        (await createCompany(B.ctx, { legalName: `Mère ${n}` })).id,
        (await createCompany(B.ctx, { legalName: `Fille ${n}` })).id,
      ]),
    );
    const results = await Promise.all(
      pairs.map(([a, b]) =>
        Promise.allSettled([
          createHolding(B.ctx, { parentCompanyId: a!, childCompanyId: b!, ownershipPct: "60" }),
          createHolding(B.ctx, { parentCompanyId: b!, childCompanyId: a!, ownershipPct: "60" }),
        ]),
      ),
    );
    for (const r of results) {
      expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
      expect(String((r.find((x) => x.status === "rejected") as PromiseRejectedResult).reason)).toMatch(/Boucle/);
    }
  });
});

describe("C07-004 : un transfert annulé ne bloque plus une suppression", () => {
  const transfer = () =>
    createTransfer(A.ctx, {
      fromEstablishmentId: lyon,
      toEstablishmentId: paris,
      transferDate: "2026-11-21",
      allowBeyondStock: true,
      lines: [{ itemId: beurre, quantity: "1", unit: "kg" }],
    }) as Promise<{ id: string }>;
  const left = async () =>
    (await db.select().from(schema.stockTransfers).where(eq(schema.stockTransfers.organizationId, A.org.id))).length;

  it("un transfert actif bloque toujours (rien n'est effacé), puis son annulation libère la société", async () => {
    const t = await transfer();
    const p = await previewCompanyDeletion(A.ctx, two);
    expect(p.blockers.some(isTransferBlocker)).toBe(true);
    await expect(deleteCompany(A.ctx, { companyId: two, confirmName: "Deux SAS" })).rejects.toThrow(/transferts/);
    expect(await left()).toBe(1);
    await cancelTransfer(A.ctx, t.id, "Erreur de saisie");
    const after = await previewCompanyDeletion(A.ctx, two);
    expect(after.blockers).toEqual([]);
    expect(after.groups.find((g) => g.key === "stock")!.items.find((i) => i.table === "stock_transfers")!.count).toBe(
      1,
    );
  });

  it("un transfert actif à côté d'un annulé garde les deux : l'annulé n'est pas effacé si la suppression échoue", async () => {
    const t = await transfer();
    await expect(deleteEstablishment(A.ctx, { establishmentId: lyon, confirmName: "Lyon" })).rejects.toThrow(
      /transferts/,
    );
    expect(await left()).toBe(2);
    await cancelTransfer(A.ctx, t.id, "Erreur de saisie");
    expect((await previewEstablishmentDeletion(A.ctx, lyon)).blockers).toEqual([]);
  });

  it("la suppression passe, l'autre restaurant et le journal des transferts restent", async () => {
    await deleteEstablishment(A.ctx, { establishmentId: lyon, confirmName: "Lyon" });
    expect(await left()).toBe(0);
    const [p] = await db.select().from(schema.establishments).where(eq(schema.establishments.id, paris));
    expect(p!.name).toBe("Paris");
    const log = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), sql`action LIKE '%transfer%'`));
    expect(log[0]!.n).toBeGreaterThanOrEqual(4);
  });

  it("hors suppression, un transfert annulé reste figé", async () => {
    const nice = (await createEstablishment(A.ctx, { companyId: two, name: "Nice" })).id;
    await buy(nice, "N1");
    const t = (await createTransfer(A.ctx, {
      fromEstablishmentId: nice,
      toEstablishmentId: paris,
      transferDate: "2026-11-21",
      allowBeyondStock: true,
      lines: [{ itemId: beurre, quantity: "1", unit: "kg" }],
    })) as { id: string };
    await cancelTransfer(A.ctx, t.id, "Erreur");
    await expect(db.delete(schema.stockTransfers).where(eq(schema.stockTransfers.id, t.id))).rejects.toThrow();
    expect(await left()).toBe(1);
  });
});
