import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { anonymizeCustomer } from "@/lib/services/reservations/customers-effacement";
import {
  createCustomer,
  customerTags,
  getCustomer,
  listCustomers,
  setConsent,
  updateCustomer,
} from "@/lib/services/reservations/customers";
import { mergeCustomers } from "@/lib/services/reservations/customers-doublons";
import { createCampaign, segmentCounts } from "@/lib/services/marketing/marketing";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const TODAY = "2026-11-29";
const ids: Record<string, string> = {};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Etiquettes");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Étiquettes SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Comptoir" })).id;
  ids.lea = (
    await createCustomer(A.ctx, {
      lastName: "Fictive",
      firstName: "Léa",
      email: "lea.tags@example.com",
      tags: "Vin nature, Famille",
    })
  ).id;
  ids.marc = (
    await createCustomer(A.ctx, {
      lastName: "Exemple",
      firstName: "Marc",
      email: "marc.tags@example.com",
      tags: ["entreprise", "vin nature"],
    })
  ).id;
  ids.zoe = (await createCustomer(A.ctx, { lastName: "Essai", firstName: "Zoé", tags: "famille" })).id;
  await createCustomer(B.ctx, { lastName: "Ailleurs", tags: "secret" });
});
afterAll(async () => {
  await pool.end();
});

describe("étiquettes des fiches clients", () => {
  it("enregistrées normalisées ; erreur claire si trop longue", async () => {
    expect((await getCustomer(A.ctx, ids.lea!, TODAY)).customer.tags).toEqual(["vin nature", "famille"]);
    await expect(createCustomer(A.ctx, { lastName: "Long", tags: "x".repeat(40) })).rejects.toThrow(/trop longue/);
  });

  it("liste filtrée par étiquette ; étiquettes de l'organisation seulement, les plus fréquentes d'abord", async () => {
    expect(
      (await listCustomers(A.ctx, { tag: "Vin Nature", today: TODAY })).rows.map((r) => r.firstName).sort(),
    ).toEqual(["Léa", "Marc"]);
    expect((await listCustomers(A.ctx, { tag: "famille", filter: "tous", today: TODAY })).total).toBe(2);
    expect(await customerTags(A.ctx)).toEqual([
      { tag: "famille", count: 2 },
      { tag: "vin nature", count: 2 },
      { tag: "entreprise", count: 1 },
    ]);
    expect(await customerTags(B.ctx)).toEqual([{ tag: "secret", count: 1 }]);
    // Compte limité à un établissement : seulement les clients venus dans cet établissement (aucun ici).
    expect(await customerTags({ ...A.ctx, role: "manager", establishmentIds: [est] })).toEqual([]);
    await expect(customerTags({ ...A.ctx, role: "staff" })).rejects.toThrow(PermissionDeniedError);
  });

  it("modification : absentes = inchangées, vides = retirées ; journal sans les valeurs", async () => {
    await updateCustomer(A.ctx, ids.zoe!, { lastName: "Essai", firstName: "Zoé", notes: "Table au calme" });
    expect((await getCustomer(A.ctx, ids.zoe!, TODAY)).customer.tags).toEqual(["famille"]);
    await updateCustomer(A.ctx, ids.zoe!, { lastName: "Essai", firstName: "Zoé", notes: "Table au calme", tags: "" });
    expect((await getCustomer(A.ctx, ids.zoe!, TODAY)).customer.tags).toEqual([]);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "customer.update")))
      .orderBy(schema.auditLog.createdAt);
    expect(audit.map((a) => (a.after as { fields: string[] }).fields)).toEqual([["notes"], ["tags"]]);
  });

  it("campagne ciblée sur une étiquette : seuls les clients d'accord qui la portent", async () => {
    for (const k of ["lea", "marc"]) await setConsent(A.ctx, ids[k]!, { email: true, sms: false, source: "ecrit" });
    await updateCustomer(A.ctx, ids.marc!, {
      lastName: "Exemple",
      firstName: "Marc",
      email: "marc.tags@example.com",
      tags: "entreprise",
    });
    const counts = await segmentCounts(A.ctx, est, TODAY);
    expect(counts).toMatchObject({ accord: 2, "tag:vin nature": 1, "tag:famille": 1, "tag:entreprise": 1 });
    const c = await createCampaign(A.ctx, {
      establishmentId: est,
      title: "Soirée vins",
      segment: "tag:vin nature",
      subject: "Soirée vins nature",
      body: "Bonjour {prénom}, soirée vins nature jeudi.",
    });
    expect(c.segment).toBe("tag:vin nature");
    await expect(
      createCampaign(A.ctx, {
        establishmentId: est,
        title: "X",
        segment: "tag:",
        subject: "Objet",
        body: "Message assez long",
      }),
    ).rejects.toThrow(/destinataires/);
  });

  it("fusion : étiquettes réunies ; anonymisation : étiquettes effacées", async () => {
    await mergeCustomers(A.ctx, ids.lea!, ids.marc!);
    expect((await getCustomer(A.ctx, ids.lea!, TODAY)).customer.tags).toEqual(["vin nature", "famille", "entreprise"]);
    await anonymizeCustomer(A.ctx, ids.lea!);
    const [row] = await db.select().from(schema.customers).where(eq(schema.customers.id, ids.lea!));
    expect(row!.tags).toEqual([]);
  });
});
