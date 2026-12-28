import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { deleteCompany, previewCompanyDeletion } from "@/lib/services/account/company-deletion";
import { deleteEstablishment, previewEstablishmentDeletion } from "@/lib/services/account/establishment-deletion";
import { createEmployee } from "@/lib/services/team/team";
import { createUser } from "@/lib/services/core/auth";
import { addDaysIso } from "@/lib/social/rules";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, markArchivesTaken, resetTestDatabase } from "./helpers";

/** Restaurant supprimé : e-mails encore en file, équipe et réservations à venir (C16-328 à C16-330). Données fictives. */
const O = schema.emailOutbox,
  N = schema.notifications;
let A: Awaited<ReturnType<typeof makeTenant>>;
let co: string, sup: string;
const tomorrow = addDaysIso(todayParis(), 1);
beforeEach(markArchivesTaken);
beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Départ");
  co = (await createCompany(A.ctx, { legalName: "Départ SAS" })).id;
  sup = (await createSupplier(A.ctx, { name: "Grossiste" })).id;
});
afterAll(async () => {
  await pool.end();
});

const place = async (name: string, companyId = co) => (await createEstablishment(A.ctx, { companyId, name })).id;
const mail = async (kind: string, text: string, toEmail = "destinataire@test.local") =>
  (
    await db
      .insert(O)
      .values({ organizationId: A.org.id, kind, toEmail, subject: "Objet", text })
      .returning({ id: O.id })
  )[0]!.id;
const booking = (est: string, token: string, status = "confirmee") =>
  db.insert(schema.reservations).values({
    organizationId: A.org.id,
    establishmentId: est,
    day: tomorrow,
    time: "20:00",
    startsAt: new Date(`${tomorrow}T19:00:00Z`),
    endsAt: new Date(`${tomorrow}T21:00:00Z`),
    covers: 2,
    status,
    name: "Client Exemple",
    email: "destinataire@test.local",
    manageToken: token,
    createdBy: A.userId,
  });
const hire = (est: string, email: string) =>
  createEmployee(A.ctx, { establishmentId: est, team: "Salle", firstName: "Lina", birthName: "Exemple", email });
const order = (est: string, status: string, mails: string[] = []) =>
  db.insert(schema.purchaseOrders).values({
    organizationId: A.org.id,
    establishmentId: est,
    supplierId: sup,
    status,
    expectedDate: tomorrow,
    emailOutboxIds: mails,
    createdBy: A.userId,
  });
const member = async (name: string, ests: string[]) => {
  const userId = await createUser({ email: `${name}@test.local`, displayName: name, password: "MotDePasseTest-123" });
  const [m] = await db
    .insert(schema.memberships)
    .values({ userId, organizationId: A.org.id, role: "manager", allEstablishments: false })
    .returning();
  await db
    .insert(schema.membershipEstablishments)
    .values(ests.map((establishmentId) => ({ membershipId: m!.id, establishmentId })));
  return userId;
};
const told = async (userId: string) =>
  (
    await db
      .select({ title: N.title, body: N.body })
      .from(N)
      .where(and(eq(N.userId, userId), eq(N.kind, "acces_change")))
  ).map((n) => `${n.title} / ${n.body}`);
const state = async (id: string) => (await db.select().from(O).where(eq(O.id, id)))[0]!.status;

describe("restaurant supprimé", () => {
  it("bon de commande et confirmation en file ne partent plus ; l'annulation et l'autre restaurant, si", async () => {
    const gone = await place("Le Quai"),
      kept = await place("La Gare");
    const mails = {
      order: await mail("commande_fournisseur", "Bon de commande"),
      otherOrder: await mail("commande_fournisseur", "Bon de commande"),
      booking: await mail("reservation_confirmation", "Gérer : https://altair.test/ma-reservation/jeton-quai."),
      otherBooking: await mail("reservation_confirmation", "Gérer : https://altair.test/ma-reservation/jeton-gare."),
      planning: await mail("planning", "Vos horaires", "lina@test.local"),
      // Salariée des deux restaurants : dans le doute, son planning part.
      bothPlanning: await mail("planning", "Vos horaires", "deux@test.local"),
      cancelled: await mail("reservation_annulation", "Votre réservation est annulée."),
    };
    await hire(gone, "lina@test.local");
    await hire(gone, "deux@test.local");
    await hire(kept, "deux@test.local");
    await order(gone, "sent", [mails.order]);
    await order(gone, "draft");
    await order(kept, "sent", [mails.otherOrder]);
    await booking(gone, "jeton-quai");
    await booking(gone, "jeton-annule", "annulee");
    await booking(kept, "jeton-gare");
    const chef = await member("chef", [gone]),
      autre = await member("autre", [kept]);

    // Dit avant de confirmer : ni la commande en brouillon, ni la réservation annulée.
    expect((await previewEstablishmentDeletion(A.ctx, gone)).notTold).toEqual({ bookings: 1, orders: 1 });
    await deleteEstablishment(A.ctx, { establishmentId: gone, confirmName: "Le Quai" });

    for (const id of [mails.order, mails.booking, mails.planning]) expect(await state(id)).toBe("echec");
    for (const id of [mails.otherOrder, mails.otherBooking, mails.bothPlanning, mails.cancelled])
      expect(await state(id)).toBe("en_attente");
    expect(await told(chef)).toEqual([
      "Restaurant supprimé : Le Quai / Vous n'y avez plus accès. Votre compte reste ouvert.",
    ]);
    expect(await told(autre)).toEqual([]);
    expect(await told(A.userId)).toEqual([]);
  });

  it("société supprimée : une seule alerte par personne, qui nomme ses restaurants", async () => {
    const other = (await createCompany(A.ctx, { legalName: "Seconde SAS" })).id;
    const one = await place("Le Phare", other),
      two = await place("Le Port", other);
    const chef = await member("double", [one, two]);
    await booking(one, "jeton-phare");
    expect((await previewCompanyDeletion(A.ctx, other)).notTold).toEqual({ bookings: 1, orders: 0 });
    await deleteCompany(A.ctx, { companyId: other, confirmName: "Seconde SAS" });
    expect(await told(chef)).toEqual([
      "2 restaurants supprimés d'ALTAIR / Le Phare, Le Port : vous n'y avez plus accès. Votre compte reste ouvert.",
    ]);
  });
});
