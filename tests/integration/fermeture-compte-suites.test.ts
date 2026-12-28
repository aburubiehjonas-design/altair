import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import {
  cancelAccountClosure,
  remindAccountClosures,
  requestAccountClosure,
} from "@/lib/services/account/account-closure";
import { afterClosure } from "@/lib/services/account/account-closure-suites";
import { createDefaultServices } from "@/lib/services/reservations/reservations-services";
import {
  publicBookingPage,
  publicGroupPage,
  publicGroupRequest,
  publicTimes,
  saveOnlineSettings,
} from "@/lib/services/reservations/online-booking";
import { createUser } from "@/lib/services/core/auth";
import { createEmployee } from "@/lib/services/team/team";
import { makeTenant, markArchivesTaken, resetTestDatabase } from "./helpers";

/** Compte bientôt fermé : clients, propriétaire et équipe (C16-331 à C16-333). Données fictives. */
const N = schema.notifications;
const T0 = new Date("2026-12-14T10:00:00Z"); // effacé le 13/01/2027
const at = (days: number) => new Date(T0.getTime() + days * 86_400_000);
const META = { ip: "198.51.100.9", userAgent: "vitest" };
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, token: string, salarie: string, chef: string;

const member = async (name: string, role: "staff" | "manager") => {
  const userId = await createUser({ email: `${name}@test.local`, displayName: name, password: "MotDePasseTest-123" });
  await db.insert(schema.memberships).values({ userId, organizationId: A.org.id, role });
  return userId;
};
const told = async (userId: string) =>
  (
    await db
      .select({ title: N.title, body: N.body, href: N.href })
      .from(N)
      .where(and(eq(N.userId, userId), inArray(N.kind, ["fermeture_equipe", "fermeture_annulee"])))
      .orderBy(N.createdAt)
  ).map((n) => `${n.title} → ${n.href}`);
const booking = (day: string, status = "confirmee") =>
  db.insert(schema.reservations).values({
    organizationId: A.org.id,
    establishmentId: est,
    day,
    time: "20:00",
    startsAt: new Date(`${day}T19:00:00Z`),
    endsAt: new Date(`${day}T21:00:00Z`),
    covers: 2,
    status,
    name: "Client Exemple",
    createdBy: A.userId,
  });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Fermeture", "owner", ["haccp", "rh", "achats", "marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Fermeture SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Quai" })).id;
  await createDefaultServices(A.ctx, est, { serviceCapacity: 500 });
  const settings = { enabled: true, maxCovers: 6, autoConfirm: true, leadMinutes: 0, days: 60, groups: true };
  token = (await saveOnlineSettings(A.ctx, { ...settings, establishmentId: est, message: "" })).onlineToken!;
  salarie = await member("lina", "staff");
  chef = await member("chef", "manager");
  const e = await createEmployee(A.ctx, {
    establishmentId: est,
    team: "Salle",
    firstName: "Lina",
    birthName: "Exemple",
  });
  await db.update(schema.employees).set({ userId: salarie }).where(eq(schema.employees.id, e.id));
  await db.insert(schema.employeeFiles).values({
    organizationId: A.org.id,
    employeeId: e.id,
    category: "bulletin",
    title: "Bulletin fictif",
    fileName: "bulletin.pdf",
    mime: "application/pdf",
    size: 4,
    data: Buffer.from("test"),
    uploadedBy: A.userId,
  });
  await markArchivesTaken();
});
afterAll(async () => {
  await pool.end();
});

describe("compte bientôt fermé", () => {
  it("le site ne prend plus de réservation pour un jour où plus personne ne la verra", async () => {
    const days = async () => (await publicBookingPage(token, T0))!.lastDay;
    expect(await days()).toBe("2027-02-11");
    expect((await publicTimes(token, "2027-01-20", 2, T0)).length).toBeGreaterThan(0);
    await requestAccountClosure(A.ctx, { confirmName: "Fermeture" }, undefined, T0);
    expect(await days()).toBe("2027-01-12");
    expect((await publicGroupPage(token, T0))!.lastDay).toBe("2027-01-12");
    expect(await publicTimes(token, "2027-01-20", 2, T0)).toEqual([]);
    expect((await publicTimes(token, "2027-01-08", 2, T0)).length).toBeGreaterThan(0);
    const group = { contactName: "Mme Test", phone: "06 11 22 33 44", eventKind: "groupe" as const, guests: 30 };
    await expect(publicGroupRequest(token, { ...group, eventDate: "2027-02-01" }, META, T0)).rejects.toThrow(
      "Pour cette date, appelez le restaurant.",
    );
  });

  it("une semaine avant : réservations perdues dites au propriétaire, équipe prévenue ; annulation dite aussi", async () => {
    await booking("2027-01-12");
    await booking("2027-01-13");
    await booking("2027-02-14", "en_attente");
    await booking("2027-02-14", "annulee");
    expect(await afterClosure(db, A.org.id, T0)).toBe(2);
    expect(await remindAccountClosures(at(23.5))).toBe(1);
    const [owner] = await db.select().from(N).where(eq(N.kind, "fermeture_rappel"));
    expect(owner!.body).toContain("2 réservations sont prévues ce jour-là ou après");
    const ferme = "Votre espace ALTAIR ferme le 13/01/2027";
    expect(await told(salarie)).toEqual([`${ferme} → /mon-planning/documents`]);
    expect(await told(chef)).toEqual([`${ferme} → /profil`]);
    await cancelAccountClosure(A.ctx);
    expect((await told(salarie)).at(-1)).toBe("Votre espace ALTAIR reste ouvert → /profil");
    expect((await told(chef)).at(-1)).toBe("Votre espace ALTAIR reste ouvert → /profil");
    // Annonce reçue par e-mail : l'annulation aussi (C16-344). Une ligne par personne, même sans boîte reliée dans l'essai.
    const D = schema.notificationDeliveries;
    const byMail = (title: string) => db.$count(D, and(eq(D.title, title), eq(D.channel, "email")));
    expect([await byMail(ferme), await byMail("Votre espace ALTAIR reste ouvert")]).toEqual([2, 2]);
  });

  it("annulée avant le rappel : l'équipe n'a rien su, on ne lui dit rien", async () => {
    await db.delete(N);
    await requestAccountClosure(A.ctx, { confirmName: "Fermeture" }, undefined, at(40));
    await cancelAccountClosure(A.ctx);
    expect(await told(salarie)).toEqual([]);
  });
});
