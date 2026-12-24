import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createCustomer, setConsent } from "@/lib/services/reservations/customers";
import { listGroupCampaigns } from "@/lib/services/marketing/group-campaigns";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let lyon: string, paris: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Tour 24");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Exemple SAS" });
  lyon = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  paris = (await createEstablishment(A.ctx, { companyId: co.id, name: "La Brasserie" })).id;
});
afterAll(async () => {
  await pool.end();
});

const read = async (id: string) => (await db.select().from(schema.customers).where(eq(schema.customers.id, id)))[0]!;
const YES = { email: true, sms: true, whatsapp: true, tracking: true, source: "oral" as const };
const fiche = async (t: typeof A, lastName: string, email: string, phone: string) => {
  const id = (await createCustomer(t.ctx, { firstName: "Léa", lastName, email, phone })).id;
  await setConsent(t.ctx, id, YES);
  return id;
};

describe("accord retiré : toutes les fiches de la même personne", () => {
  it("chaque moyen de contact est retiré sur l'autre fiche, sans toucher aux autres clients ni organisations", async () => {
    const one = await fiche(A, "Essai", "lea@example.com", "06 12 34 56 78");
    // Fiche importée : même adresse et même numéro, écrits autrement.
    const [twin] = await db
      .insert(schema.customers)
      .values({ organizationId: A.org.id, lastName: "Essai", email: "Lea@Example.com", phone: "+33612345678" })
      .returning({ id: schema.customers.id });
    await setConsent(A.ctx, twin!.id, YES);
    const other = await fiche(A, "Autre", "marc@example.com", "06 99 99 99 99");
    const elsewhere = await fiche(B, "Essai", "lea@example.com", "06 12 34 56 78");

    await setConsent(A.ctx, one, { ...YES, email: false, tracking: false });
    expect(await read(twin!.id)).toMatchObject({
      consentEmail: false,
      consentEmailTracking: false,
      consentEmailSource: "retrait",
      consentSms: true,
      consentWhatsapp: true,
    });
    await setConsent(A.ctx, one, { email: false, sms: false, whatsapp: false });
    expect(await read(twin!.id)).toMatchObject({ consentSms: false, consentWhatsapp: false });

    expect(await read(other)).toMatchObject({ consentEmail: true, consentSms: true, consentWhatsapp: true });
    expect(await read(elsewhere)).toMatchObject({ consentEmail: true, consentSms: true, consentWhatsapp: true });
    const log = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, twin!.id));
    const withdrawn = log.map((l) => l.after as Record<string, unknown>).filter((a) => a.source === "retrait");
    // Le journal dit quel accord est retiré : « non », jamais une valeur masquée.
    expect(withdrawn).toHaveLength(3);
    expect(Object.assign({}, ...withdrawn)).toEqual({
      consentEmail: false,
      consentSms: false,
      consentWhatsapp: false,
      source: "retrait",
    });
  });

  it("donner un accord sur une fiche ne le donne pas sur l'autre", async () => {
    const [a, b] = await db
      .insert(schema.customers)
      .values([
        { organizationId: A.org.id, lastName: "Double", email: "double@example.com" },
        { organizationId: A.org.id, lastName: "Double", email: "double@example.com" },
      ])
      .returning({ id: schema.customers.id });
    await setConsent(A.ctx, a!.id, { email: true, sms: false, source: "oral" });
    expect((await read(b!.id)).consentEmail).toBe(false);
  });
});

describe("campagnes de groupe : accès limité à un restaurant", () => {
  it("20 campagnes plus récentes des autres restaurants ne cachent plus la sienne", async () => {
    const add = async (title: string, establishmentId: string, day: number) => {
      const at = new Date(Date.UTC(2026, 9, day, 10));
      const [c] = await db
        .insert(schema.groupCampaigns)
        .values({ organizationId: A.org.id, title, googleText: "Texte", scheduledAt: at, createdAt: at })
        .returning({ id: schema.groupCampaigns.id });
      await db
        .insert(schema.groupCampaignSites)
        .values({ campaignId: c!.id, organizationId: A.org.id, establishmentId });
    };
    await add("Rentrée à Paris", paris, 1);
    for (let i = 0; i < 20; i++) await add(`Lyon ${i}`, lyon, 2 + i);
    const seen = await listGroupCampaigns({ ...A.ctx, role: "viewer" as const, establishmentIds: [paris] });
    expect(seen.map((c) => c.title)).toEqual(["Rentrée à Paris"]);
    expect(await listGroupCampaigns(A.ctx)).toHaveLength(20);
  });
});
