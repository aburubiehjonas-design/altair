/** Restaurant fermé pour congés ou travaux : ni commande récurrente à supprimer, ni relevé réclamé (audit 360° 16, tours 130 à 132). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, like } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { openCorrectiveActionTx } from "@/lib/services/haccp/haccp-corrective-commun";
import { openDaysOf, openOnDay } from "@/lib/services/haccp/haccp-jours-ouverts";
import { runCorrectiveReminders } from "@/lib/services/haccp/haccp-corrective-rappels";
import { saveChecklistTemplate } from "@/lib/services/haccp/haccp-listes-controle";
import { runOrderTemplates, saveOrderTemplate } from "@/lib/services/purchasing/order-templates";
import { createProduct } from "@/lib/services/purchasing/products";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let ferme: string, ouvert: string, conges: string;
const lundi = (day: string) => new Date(`${day}T07:00:00Z`);
const enPause = () =>
  db
    .select({ body: schema.notifications.body })
    .from(schema.notifications)
    .where(
      and(
        eq(schema.notifications.userId, A.userId),
        like(schema.notifications.title, "%Commande récurrente en pause : Lundi gauche"),
      ),
    );
const fermeReservations = (establishmentId: string, days: string[]) =>
  db.insert(schema.reservationExceptions).values(
    days.map((day) => ({
      organizationId: A.org.id,
      establishmentId,
      day,
      closed: true,
      createdBy: A.userId,
    })),
  );

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Congés");
  const co = await createCompany(A.ctx, { legalName: "Congés SAS" });
  const est = async (name: string) => (await createEstablishment(A.ctx, { companyId: co.id, name })).id;
  ferme = await est("Rive gauche");
  ouvert = await est("Rive droite");
  conges = await est("Rive nord");
  const sup = (await createSupplier(A.ctx, { name: "Crèmerie", leadTimeDays: 1 } as never)).id;
  const creme = (
    await createProduct(A.ctx, {
      name: "Crème",
      unit: "kg",
      category: "food",
      family: "Crèmerie",
      catalogPriceHt: "10",
    })
  ).id;
  for (const [establishmentId, name] of [
    [ferme, "Lundi gauche"],
    [ouvert, "Lundi droite"],
  ] as const)
    await saveOrderTemplate(A.ctx, null, {
      establishmentId,
      supplierId: sup,
      name,
      weekdays: [1],
      lines: [{ itemId: creme, amount: "2" }],
    });
  // Du mardi 2 au mardi 23 mars 2027.
  await db.insert(schema.haccpDaySettings).values({
    organizationId: A.org.id,
    establishmentId: ferme,
    closures: [{ from: "2027-03-02", to: "2027-03-23", label: "Congés" }],
  } as never);
});
afterAll(async () => {
  await pool.end();
});

describe("Commande récurrente pendant les congés (C16-272)", () => {
  it("rien n'est préparé, une seule alerte ; la réouverture se prépare comme d'habitude ; l'autre restaurant commande", async () => {
    expect((await runOrderTemplates(lundi("2027-03-01"))).prepared).toBe(2); // veille des congés
    expect((await runOrderTemplates(lundi("2027-03-08"))).prepared).toBe(1);
    expect((await runOrderTemplates(lundi("2027-03-15"))).prepared).toBe(1);
    const pause = await enPause();
    expect(pause).toHaveLength(1);
    expect(pause[0]!.body).toContain("noté fermé jusqu'au 23/03/2027");
    // Lundi 22, livrée le 23, veille de la réouverture : elle sert à rouvrir.
    expect((await runOrderTemplates(lundi("2027-03-22"))).prepared).toBe(2);
    expect((await runOrderTemplates(lundi("2027-03-29"))).prepared).toBe(2);
    const O = schema.purchaseOrders;
    expect(await db.select().from(O).where(eq(O.establishmentId, ferme))).toHaveLength(3);
    expect(await db.select().from(O).where(eq(O.establishmentId, ouvert))).toHaveLength(5);
  });
});

describe("Congés notés seulement dans Réservations (C16-273)", () => {
  const semaine = ["2027-04-05", "2027-04-06", "2027-04-07", "2027-04-08"];

  it("aucun relevé attendu ces jours-là ; une privatisation d'un ou deux jours n'arrête rien", async () => {
    await fermeReservations(conges, semaine);
    await fermeReservations(ouvert, semaine.slice(0, 2));
    for (const day of semaine) expect(await openOnDay(db, conges, day)).toBe(false);
    expect(await openOnDay(db, conges, "2027-04-04")).toBe(true);
    expect(await openOnDay(db, conges, "2027-04-09")).toBe(true);
    for (const day of semaine) expect(await openOnDay(db, ouvert, day)).toBe(true);
    expect([...(await openDaysOf(db, [conges], [...semaine, "2027-04-09"]))]).toEqual([`${conges}|2027-04-09`]);
  });

  it("quelqu'un au planning, une liste remplie ou « On est ouvert » : le jour compte", async () => {
    await db.insert(schema.shifts).values({
      organizationId: A.org.id,
      establishmentId: conges,
      date: semaine[0]!,
      team: "cuisine",
      position: "Cuisine",
      startTime: "10:00",
      endTime: "15:00",
      createdBy: A.userId,
    } as never);
    await db.insert(schema.haccpDaySettings).values({
      organizationId: A.org.id,
      establishmentId: conges,
      closedWeekdays: [],
      openDays: [semaine[1]!],
    } as never);
    const liste = await saveChecklistTemplate(A.ctx, null, {
      establishmentId: conges,
      name: "Ouverture",
      items: ["Gaz coupé"],
    });
    await db.insert(schema.checklistRuns).values({
      organizationId: A.org.id,
      establishmentId: conges,
      templateId: liste.id,
      templateName: "Ouverture",
      answers: [{ label: "Gaz coupé", answer: "oui", comment: null }],
      yesCount: 1,
      noCount: 0,
      naCount: 0,
      doneAt: new Date(`${semaine[2]}T10:00:00Z`),
      recordedBy: A.userId,
    } as never);
    expect(await openOnDay(db, conges, semaine[0]!)).toBe(true);
    expect(await openOnDay(db, conges, semaine[1]!)).toBe(true);
    expect(await openOnDay(db, conges, semaine[2]!)).toBe(true);
    expect(await openOnDay(db, conges, semaine[3]!)).toBe(false);
  });
});

describe("Relances d'écarts pendant les congés (C16-274)", () => {
  const relances = () =>
    db
      .select({ body: schema.notifications.body })
      .from(schema.notifications)
      .where(and(eq(schema.notifications.userId, A.userId), eq(schema.notifications.kind, "ecart_en_retard")));
  const ecart = (source: "releves_manquants" | "sonde_hors_plage", title: string, detectedAt: Date) =>
    db.transaction((tx) =>
      openCorrectiveActionTx(tx, {
        organizationId: A.org.id,
        establishmentId: ferme,
        source,
        dedupKey: title,
        title,
        detail: "",
        detectedAt,
      }),
    );

  it("un relevé oublié la veille du départ attend la réouverture ; un frigo trop chaud est relancé tout de suite", async () => {
    await ecart("releves_manquants", "Relevés incomplets le 01/03", new Date("2027-03-02T07:00:00Z"));
    expect((await runCorrectiveReminders(new Date("2027-03-03T10:00:00Z"))).sent).toBe(0);
    expect((await runCorrectiveReminders(new Date("2027-03-06T10:00:00Z"))).sent).toBe(0);
    await ecart("sonde_hors_plage", "Chambre froide à 12 °C", new Date("2027-03-10T07:00:00Z"));
    expect((await runCorrectiveReminders(new Date("2027-03-10T10:00:00Z"))).sent).toBe(1);
    expect((await relances())[0]!.body).toBe("Chambre froide à 12 °C · Relevés incomplets le 01/03");
    expect((await runCorrectiveReminders(new Date("2027-03-24T10:00:00Z"))).sent).toBe(2); // une relance par écart
    expect((await runCorrectiveReminders(new Date("2027-03-24T11:00:00Z"))).sent).toBe(0);
  });
});
