import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createUser } from "@/lib/services/auth";
import { createCompany, createEstablishment } from "@/lib/services/structure";
import { createEmployee } from "@/lib/services/team";
import { createShift } from "@/lib/services/planning";
import { createDefaultServices, createReservation } from "@/lib/services/reservations";
import { createCustomer } from "@/lib/services/customers";
import { postLogbookEntry } from "@/lib/services/logbook";
import { BriefingError, declareOutage, restoreOutage, serviceBriefing } from "@/lib/services/briefing";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

// MET-009 / IA-001 : briefing du service et plats épuisés. Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, chef: AccessContext, waiter: AccessContext, offDuty: AccessContext;
const today = todayParis();

async function member(firstName: string, role: AccessContext["role"], shift: [string, string] | null, team = "Salle"): Promise<AccessContext> {
  const userId = await createUser({ email: `${firstName.toLowerCase()}@briefing.test`, displayName: firstName, password: "MotDePasseTest-123" });
  await db.insert(schema.memberships).values({ userId, organizationId: A.ctx.organizationId, role });
  const emp = await createEmployee(A.ctx, { establishmentId: est, team, firstName, birthName: "Test", contract: { kind: "cdi", startDate: "2026-01-01", position: team, weeklyHours: "35", hourlyRateGross: "13" } });
  await db.update(schema.employees).set({ userId }).where(eq(schema.employees.id, emp.id));
  if (shift) await createShift(A.ctx, { establishmentId: est, employeeId: emp.id, date: today, startTime: shift[0], endTime: shift[1] });
  return { userId, organizationId: A.ctx.organizationId, role, establishmentIds: null };
}
const bell = async (u: AccessContext, kind: string) => (await db.select().from(schema.notifications).where(and(eq(schema.notifications.userId, u.userId), eq(schema.notifications.kind, kind)))).length;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Briefing");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Briefing SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Comptoir" })).id;
  chef = await member("Chef", "chef", ["09:00", "15:00"], "Cuisine");
  waiter = await member("Nina", "staff", ["11:00", "15:00"]);
  offDuty = await member("Paul", "staff", null);
  await createDefaultServices(A.ctx, est);
});
afterAll(async () => { await pool.end(); });

describe("Plats épuisés (« 86 »)", () => {
  let id: string;
  it("la cuisine signale un plat épuisé : l'équipe au planning et les responsables sont prévenus, pas ceux qui ne travaillent pas", async () => {
    const r = await declareOutage(chef, { establishmentId: est, label: "Tarte du jour", note: "Proposer la mousse" });
    id = r.id;
    expect(await bell(waiter, "plat_epuise")).toBe(1);
    expect(await bell(A.ctx, "plat_epuise")).toBe(1); // propriétaire : reservations.manage
    expect(await bell(offDuty, "plat_epuise")).toBe(0);
    expect(await bell(chef, "plat_epuise")).toBe(0); // l'auteur ne se prévient pas lui-même
    await expect(declareOutage(waiter, { establishmentId: est, label: "tarte du jour" })).rejects.toThrow(BriefingError);
    await expect(declareOutage(B.ctx, { establishmentId: est, label: "Autre" })).rejects.toThrow();
    const [log] = await db.select().from(schema.auditLog).where(and(eq(schema.auditLog.entityId, id), eq(schema.auditLog.action, "dish_outage.declare")));
    expect(log).toBeTruthy();
  });

  it("le plat revient : remis disponible une seule fois, l'équipe est prévenue ; la trace reste", async () => {
    await restoreOutage(waiter, id);
    expect(await bell(chef, "plat_disponible")).toBe(1);
    await expect(restoreOutage(chef, id)).rejects.toThrow(/déjà de nouveau disponible/);
    await expect(restoreOutage(B.ctx, id)).rejects.toThrow(BriefingError);
    const b = await serviceBriefing(A.ctx, est);
    expect(b.outages).toHaveLength(1);
    expect(b.outages[0]!.restoredAt).toBeInstanceOf(Date);
  });
});

describe("Briefing du service", () => {
  it("réservations, clients à surveiller (VIP, allergies, accord à recueillir), équipe, consignes, selon les droits", async () => {
    const vip = await createCustomer(A.ctx, { lastName: "Martin", phone: "0612345601", vip: true, allergies: "Arachide", allergiesConsent: true });
    const old = await createCustomer(A.ctx, { lastName: "Durand", phone: "0612345602" });
    await db.update(schema.customers).set({ allergies: "Gluten" }).where(eq(schema.customers.id, old.id));
    await createReservation(A.ctx, { establishmentId: est, day: today, time: "12:30", covers: 2, name: "Martin", phone: "0612345601", customerId: vip.id } as never);
    await createReservation(A.ctx, { establishmentId: est, day: today, time: "13:00", covers: 3, name: "Durand", phone: "0612345602", customerId: old.id } as never);
    await createReservation(A.ctx, { establishmentId: est, day: today, time: "12:00", covers: 2, name: "Simple", phone: "0612345603" });
    await postLogbookEntry(chef, { establishmentId: est, body: "Livraison de poisson en retard, pas de bar ce midi", important: true });
    await declareOutage(chef, { establishmentId: est, label: "Bar de ligne" });

    const b = await serviceBriefing(A.ctx, est);
    expect(b.reservations!.totals).toMatchObject({ count: 3, covers: 7 });
    expect(b.reservations!.watch.map((r) => r.name)).toEqual(["Martin", "Durand"]);
    expect(b.reservations!.watch[0]).toMatchObject({ vip: true, allergies: "Arachide", consentMissing: false });
    expect(b.reservations!.watch[1]).toMatchObject({ allergies: "Gluten", consentMissing: true });
    expect(b.staffCount).toBe(2);
    expect(b.teams.map((t) => t.team).sort()).toEqual(["Cuisine", "Salle"]);
    expect(b.logbook![0]!.body).toMatch(/poisson/);
    expect(b.outages.filter((o) => !o.restoredAt).map((o) => o.label)).toEqual(["Bar de ligne"]);

    // Serveur : pas de droit sur les réservations ni les fiches clients, mais l'équipe, les consignes et les plats épuisés.
    const w = await serviceBriefing(waiter, est);
    expect(w.reservations).toBeNull();
    expect(w.outages.some((o) => o.label === "Bar de ligne")).toBe(true);
    expect(w.logbook).not.toBeNull();
    await expect(serviceBriefing(B.ctx, est)).rejects.toThrow(PermissionDeniedError);
  });

  it("allergies déclarées en ligne, fiches clients masquées et effectif sans doublon de coupure (revue lot 10)", async () => {
    await createReservation(A.ctx, { establishmentId: est, day: today, time: "20:00", covers: 2, name: "Leroy", phone: "0612345604" }, undefined, { allergies: "Sésame", consentAt: new Date() });
    // Nina fait une coupure : un second shift le soir, elle compte toujours pour une personne.
    const [nina] = await db.select().from(schema.employees).where(and(eq(schema.employees.organizationId, A.ctx.organizationId), eq(schema.employees.firstName, "Nina")));
    await createShift(A.ctx, { establishmentId: est, employeeId: nina!.id, date: today, startTime: "19:00", endTime: "23:00" });
    const b = await serviceBriefing(A.ctx, est);
    expect(b.staffCount).toBe(2);
    expect(b.reservations!.watch.find((r) => r.name === "Leroy")).toMatchObject({ onlineAllergies: "Sésame" });
    expect(b.reservations!.customersHidden).toBe(false);
    // Lecteur : voit les réservations, pas les fiches clients ; le briefing le dit au lieu de taire les allergies de fiche.
    const v = await serviceBriefing({ ...A.ctx, role: "viewer" }, est);
    expect(v.reservations!.customersHidden).toBe(true);
    expect(v.reservations!.watch.find((r) => r.name === "Leroy")).toMatchObject({ onlineAllergies: "Sésame" });
  });
});

