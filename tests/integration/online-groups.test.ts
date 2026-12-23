import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createDefaultServices } from "@/lib/services/reservations/reservations";
import {
  getOnlineSettings,
  publicBookingPage,
  publicGroupPage,
  publicGroupRequest,
  saveOnlineSettings,
} from "@/lib/services/reservations/online-booking";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, token: string;
const NOW = new Date("2026-12-03T10:00:00Z");
const META = { ip: "198.51.100.20", userAgent: "vitest" };
const settings = (o: Record<string, unknown> = {}) => ({
  establishmentId: est,
  enabled: true,
  maxCovers: 8,
  autoConfirm: false,
  leadMinutes: 120,
  days: 30,
  message: null,
  groups: true,
  ...o,
});
const request = (o: Record<string, unknown> = {}) => ({
  eventKind: "seminaire" as const,
  eventDate: "2027-03-12",
  guests: "35",
  contactName: "Sophie Martin",
  company: "Atelier Nord",
  phone: "06 12 34 56 78",
  email: "sophie@example.com",
  message: "Déjeuner assis, budget 45 € par personne.",
  ...o,
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Groupes");
  const co = await createCompany(A.ctx, { legalName: "Groupes SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "La Brasserie" })).id;
  await createDefaultServices(A.ctx, est, { serviceCapacity: 500 });
});
afterAll(async () => {
  await pool.end();
});

describe("demandes de groupe en ligne", () => {
  it("fermées tant que l'option n'est pas cochée ; la réservation classique reste ouverte", async () => {
    token = (await saveOnlineSettings(A.ctx, settings({ groups: false }))).onlineToken!;
    expect(await publicGroupPage(token, NOW)).toBeNull();
    expect(await publicBookingPage(token, NOW)).toMatchObject({ groups: false });
    await expect(publicGroupRequest(token, request(), META, NOW)).rejects.toThrow(/pas disponibles/);
    await saveOnlineSettings(A.ctx, settings());
    expect((await getOnlineSettings(A.ctx, est)).groups).toBe(true);
    expect(await publicBookingPage(token, NOW)).toMatchObject({ groups: true });
    expect(await publicGroupPage(token, NOW)).toMatchObject({ restaurant: "La Brasserie", firstDay: "2026-12-03" });
  });

  it("crée la demande dans Commercial, relance du jour, cloche et journal", async () => {
    const r = await publicGroupRequest(token, request(), META, NOW);
    const [lead] = await db.select().from(schema.leads).where(eq(schema.leads.id, r.leadId));
    expect(lead).toMatchObject({
      organizationId: A.org.id,
      establishmentId: est,
      eventKind: "seminaire",
      eventDate: "2027-03-12",
      guests: 35,
      contactName: "Sophie Martin",
      company: "Atelier Nord",
      source: "site",
      stage: "nouveau",
      nextActionOn: "2026-12-03",
      title: "Séminaire / repas d'affaires : 35 pers. (Atelier Nord)",
    });
    expect(lead!.notes).toContain("budget 45 €");
    const notes = await db
      .select()
      .from(schema.notifications)
      .where(and(eq(schema.notifications.organizationId, A.org.id), eq(schema.notifications.kind, "groupe_en_ligne")));
    expect(notes).toHaveLength(1);
    // La page Commercial est retirée depuis la v0.747 : la cloche prévient, sans lien mort.
    expect(notes[0]!.href).toBeNull();
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "lead.create")));
    expect(audit).toHaveLength(1);
  });

  it("garde-fous : contact obligatoire, date passée, champ piège, limite par connexion", async () => {
    await expect(publicGroupRequest(token, request({ phone: "", email: "" }), META, NOW)).rejects.toThrow(
      /téléphone ou un e-mail/,
    );
    await expect(publicGroupRequest(token, request({ eventDate: "2026-11-01" }), META, NOW)).rejects.toThrow(
      /date à venir/,
    );
    await expect(publicGroupRequest(token, request({ guests: "0" }), META, NOW)).rejects.toThrow(/personnes/);
    await expect(publicGroupRequest(token, request({ website: "http://spam" }), META, NOW)).rejects.toThrow(/refusée/);
    // Même limite par connexion que la réservation de table (5 demandes par heure).
    for (let i = 0; i < 4; i++) await db.insert(schema.authThrottle).values({ ip: META.ip, kind: "booking" });
    await expect(publicGroupRequest(token, request(), META, NOW)).rejects.toThrow(/Trop de demandes/);
    expect(await publicGroupRequest(token, request(), { ip: "198.51.100.21", userAgent: null }, NOW)).toMatchObject({
      organizationId: A.org.id,
    });
  });
});
