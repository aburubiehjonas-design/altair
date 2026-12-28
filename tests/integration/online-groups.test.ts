import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, like } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createDefaultServices } from "@/lib/services/reservations/reservations-services";
import {
  getOnlineSettings,
  publicBookingPage,
  publicGroupPage,
  publicGroupRequest,
  saveOnlineSettings,
} from "@/lib/services/reservations/online-booking";
import { createReservation, setReservationStatus } from "@/lib/services/reservations/reservations";
import { publicPhone } from "@/lib/services/marketing/seo";
import {
  acceptedNotBooked,
  coversOnDays,
  dueFollowUps,
  listLeads,
  setLeadStage,
} from "@/lib/services/marketing/commercial";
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
  A = await makeTenant("Groupes", "owner", ["haccp", "rh", "achats", "marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Groupes SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "La Brasserie" })).id;
  await createDefaultServices(A.ctx, est, { serviceCapacity: 500 });
});
afterAll(async () => {
  await pool.end();
});

describe("demandes de groupe en ligne", () => {
  it("la page de groupe montre le numéro public et le message du restaurant", async () => {
    const t = (await saveOnlineSettings(A.ctx, settings({ message: "Terrasse fermée en hiver" }))).onlineToken!;
    const page = (await publicGroupPage(t, NOW))!;
    expect(page.message).toBe("Terrasse fermée en hiver");
    expect(await publicPhone(page.establishmentId, page.organizationId)).toBeNull();
    await db
      .insert(schema.seoProfiles)
      .values({ organizationId: A.org.id, establishmentId: est, phone: "+33140000000" });
    expect(await publicPhone(page.establishmentId, page.organizationId)).toBe("+33140000000");
  });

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
    await expect(
      publicGroupRequest(token, { ...request(), contactName: "Voir www.piege.test" }, META, NOW),
    ).rejects.toThrow(/adresse de site/);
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
    // Audit 360° (C04-033) : la cloche ouvre la demande dans Groupes (la page Commercial est retirée depuis la v0.747).
    expect(notes[0]!.href).toBe(`/groupes?e=${est}&demande=${r.leadId}#demande-${r.leadId}`);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "lead.create")));
    expect(audit).toHaveLength(1);
  });

  it("C04-033 : la demande se lit et se classe dans Groupes, avec téléphone et message", async () => {
    const [l] = await listLeads(A.ctx, est, NOW);
    expect(l).toMatchObject({ contactName: "Sophie Martin", email: "sophie@example.com", stage: "nouveau" });
    expect(l!.phone).toBeTruthy();
    expect(l!.notes).toContain("Déjeuner assis");
    expect(await dueFollowUps(A.ctx, [est], "2026-12-03")).toHaveLength(1);

    await setLeadStage(A.ctx, l!.id, "contacte");
    expect((await listLeads(A.ctx, est, NOW))[0]!.stage).toBe("contacte");
    expect(await dueFollowUps(A.ctx, [est], "2026-12-03")).toHaveLength(0);
    // Classée : encore visible 30 jours, puis seulement en base ; elle se rouvre.
    await setLeadStage(A.ctx, l!.id, "perdu");
    expect(await listLeads(A.ctx, est)).toHaveLength(1);
    expect(await listLeads(A.ctx, est, new Date(Date.now() + 31 * 86_400_000))).toHaveLength(0);
    await setLeadStage(A.ctx, l!.id, "nouveau");
    await expect(setLeadStage(A.ctx, l!.id, "inconnue")).rejects.toThrow(/Étape/);
    await expect(setLeadStage(A.ctx, "x", "perdu")).rejects.toThrow(/introuvable/);

    const B = await makeTenant("Voisin", "owner", ["haccp", "rh", "achats", "marketing"]);
    await expect(listLeads(B.ctx, est, NOW)).rejects.toThrow();
    await expect(setLeadStage(B.ctx, l!.id, "perdu")).rejects.toThrow(/introuvable/);
    expect((await listLeads(A.ctx, est, NOW))[0]!.stage).toBe("nouveau");
  });

  it("C04-289 : acceptée, elle reste à noter tant qu'aucune réservation ne lui répond ce jour-là", async () => {
    const [l] = await listLeads(A.ctx, est);
    await setLeadStage(A.ctx, l!.id, "gagne");
    const noted = async () => (await listLeads(A.ctx, est)).find((x) => x.id === l!.id)!.noted;
    const state = async () => (await listLeads(A.ctx, est)).find((x) => x.id === l!.id)!;
    const todo = async () => (await acceptedNotBooked(A.ctx, est, NOW)).map((x) => x.id);
    const book = (day: string, phone: string, covers = 35) =>
      createReservation(A.ctx, {
        establishmentId: est,
        day,
        time: "12:30",
        covers,
        name: "Sophie Martin",
        phone,
        source: "telephone",
      } as never);
    expect(await noted()).toBe(false);
    expect(await todo()).toEqual([l!.id]);
    // Une table pour deux, un autre jour : ce n'est pas le groupe.
    await book("2027-03-13", "06 12 34 56 78", 2);
    await book("2027-03-12", "06 00 00 00 00");
    expect(await noted()).toBe(false);
    const { reservation } = await book("2027-03-12", "+33 6 12 34 56 78");
    expect(await noted()).toBe(true);
    expect(await todo()).toEqual([]);
    expect((await coversOnDays(A.ctx, est, ["2027-03-12", "2027-03-14"])).get("2027-03-12")).toBe(70);
    // Annulée ensuite : dite annulée, et l'accueil ne demande pas de la noter de nouveau (C04-326).
    await setReservationStatus(A.ctx, reservation.id, "annulee", { reason: "Reporté" });
    expect(await state()).toMatchObject({ noted: false, cancelled: true });
    expect(await todo()).toEqual([]);
    // Reportée au lendemain avec le client : même contact, même nombre de personnes.
    const moved = await book("2027-03-14", "+33 6 12 34 56 78");
    expect(await state()).toMatchObject({ noted: true, cancelled: false });
    await setReservationStatus(A.ctx, moved.reservation.id, "annulee", { reason: "Annulé" });
    // Acceptée depuis plus de 30 jours : elle reste à l'écran jusqu'à son jour, puis la quitte (C04-323).
    await db
      .update(schema.leads)
      .set({ closedAt: new Date("2026-12-03T10:00:00Z") })
      .where(eq(schema.leads.id, l!.id));
    const shown = async (at: string) => (await listLeads(A.ctx, est, new Date(at))).some((x) => x.id === l!.id);
    expect(await shown("2027-03-12T10:00:00Z")).toBe(true);
    expect(await shown("2027-03-13T10:00:00Z")).toBe(false);
    await setLeadStage(A.ctx, l!.id, "contacte");
  });

  it("garde-fous : contact obligatoire, date passée, champ piège, limite par connexion", async () => {
    await expect(publicGroupRequest(token, request({ phone: "", email: "" }), META, NOW)).rejects.toThrow(
      /téléphone ou un e-mail/,
    );
    await expect(publicGroupRequest(token, request({ phone: "12" }), META, NOW)).rejects.toThrow(/incomplet/);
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

  it("une rafale au même instant ne dépasse pas la limite, et une demande refusée ne prend pas la place d'une autre", async () => {
    const ip = { ip: "198.51.100.30", userAgent: null };
    const avant = (await listLeads(A.ctx, est, NOW)).length;
    // Refusée après la réservation de la place : elle est rendue.
    for (let i = 0; i < 6; i++)
      await expect(publicGroupRequest(token, request({ eventDate: "2026-11-01" }), ip, NOW)).rejects.toThrow(
        /date à venir/,
      );
    const r = await Promise.allSettled(
      Array.from({ length: 20 }, (_, i) => publicGroupRequest(token, request({ contactName: `Rafale ${i}` }), ip, NOW)),
    );
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(5);
    expect((await listLeads(A.ctx, est, NOW)).length - avant).toBe(5);
  });
});

it("double appui sur « Envoyer » : une seule demande, une seule alerte (C16-324)", async () => {
  const t = (await saveOnlineSettings(A.ctx, settings())).onlineToken!;
  const twice = { ...META, ip: "198.51.100.77" };
  const both = await Promise.all(
    [1, 2, 3].map(() => publicGroupRequest(t, request({ contactName: "Double Appui" }), twice, NOW)),
  );
  expect(new Set(both.map((r) => r.leadId)).size).toBe(1);
  expect(await db.$count(schema.leads, eq(schema.leads.contactName, "Double Appui"))).toBe(1);
  expect(await db.$count(schema.notifications, like(schema.notifications.body, "Double Appui%"))).toBe(1);
});
