/** Audit 360°, chantier 16, tour 178 : rappels de la semaine de deux restaurants du même nom, ou d'un restaurant renommé. Données fictives. */
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { runMaintenanceReminders } from "@/lib/services/administratif/administratif-entretien";
import { runSafetyReminders } from "@/lib/services/administratif/administratif-securite";
import { saveEquipmentDetails } from "@/lib/services/compliance/maintenance";
import { addRegisterEntry } from "@/lib/services/compliance/registers";
import { setPreference } from "@/lib/services/core/notification-preferences";
import { settleSolvedAlerts } from "@/lib/services/core/notification-settle";
import { saveEquipment } from "@/lib/services/haccp/haccp-materiel";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

const now = new Date();
const N = schema.notifications,
  D = schema.notificationDeliveries,
  T = schema.establishments;
let A: Awaited<ReturnType<typeof makeTenant>>, company: string;

/** Restaurant avec un contrôle et un entretien en retard : un rappel de chaque sorte par semaine. */
async function late(name: string) {
  const e = await createEstablishment(A.ctx, { companyId: company, name });
  const q = await saveEquipment(A.ctx, null, {
    establishmentId: e.id,
    name: "Hotte",
    kind: "hotte",
    location: "",
    tempTracked: false,
  });
  await saveEquipmentDetails(A.ctx, q.id, { serviceEveryMonths: "6", installedOn: "2024-01-10" });
  await addRegisterEntry(
    A.ctx,
    { establishmentId: e.id, kind: "controle", topic: "extincteurs", performedOn: "2024-01-10" },
    todayParis(now),
  );
  return { id: e.id, equipment: q.id };
}
const pass = async (at = now) => [await runSafetyReminders(at, 11, db), await runMaintenanceReminders(at, 11, db)];
const unread = async () =>
  (
    await db
      .select({ title: N.title })
      .from(N)
      .where(and(eq(N.organizationId, A.org.id), isNull(N.readAt)))
      .orderBy(asc(N.title))
  ).map((r) => r.title);
/** Le temps passe : tout ce qui a été envoyé l'a été `days` jours plus tôt. */
const later = async (days: number) => {
  await db.update(N).set({ createdAt: sql`${N.createdAt} - ${days} * interval '1 day'` });
  await db.update(D).set({ createdAt: sql`${D.createdAt} - ${days} * interval '1 day'` });
};
const both = (name: string) => [`${name} : pannes et entretien à suivre`, `${name} : sécurité à mettre à jour`];

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Enseigne");
  company = (await createCompany(A.ctx, { legalName: "Enseigne SAS" })).id;
});
beforeEach(async () => {
  await db.delete(D);
  await db.delete(N);
  await db.update(T).set({ name: "Fermé" }).where(eq(T.organizationId, A.org.id));
  await db.delete(schema.registerEntries);
  await db.delete(schema.equipment);
});
afterAll(() => pool.end());

it("deux restaurants du même nom reçoivent chacun leurs rappels, une fois par semaine", async () => {
  const one = await late("Chez Fictif");
  await late("Chez Fictif");
  expect(await pass()).toEqual([2, 2]);
  expect(await unread()).toEqual([...both("Chez Fictif"), ...both("Chez Fictif")].sort());
  expect(await pass()).toEqual([0, 0]);
  await settleSolvedAlerts();
  expect(await unread()).toHaveLength(4);
  // Dans le premier, tout ce qui était suivi est retiré (C16-323) : ses rappels s'éteignent, ceux de l'autre restent.
  await db.update(schema.equipment).set({ archivedAt: now }).where(eq(schema.equipment.id, one.equipment));
  await db.delete(schema.registerEntries).where(eq(schema.registerEntries.establishmentId, one.id));
  expect(await pass()).toEqual([0, 0]);
  expect(await unread()).toEqual(both("Chez Fictif"));
  await later(8);
  expect(await pass()).toEqual([1, 1]);
  await settleSolvedAlerts();
  expect(await unread()).toEqual(both("Chez Fictif"));
});

it("nom corrigé dans la semaine : pas de second rappel ; la semaine suivante, un seul reste non lu", async () => {
  const e = await late("Bistro Fictif");
  expect(await pass()).toEqual([1, 1]);
  await db.update(T).set({ name: "Bistrot Fictif" }).where(eq(T.id, e.id));
  expect(await pass()).toEqual([0, 0]);
  await later(8);
  expect(await pass()).toEqual([1, 1]);
  expect(await unread()).toEqual(both("Bistrot Fictif"));
});

it("cloche coupée, ou rappel supprimé de la cloche : toujours une fois par semaine", async () => {
  const category = "securite_restaurant";
  await late("Muet");
  await setPreference(A.ctx, { category, channel: "in_app", enabled: false }, db);
  await setPreference(A.ctx, { category, channel: "email", enabled: true }, db).catch(() => null);
  const [first] = await pass();
  expect((await pass())[0]).toBe(0);
  await setPreference(A.ctx, { category, channel: "in_app", enabled: true }, db);
  if (!first) expect((await pass())[0]).toBe(1);
  await db.delete(N);
  expect(await pass()).toEqual([0, 0]);
});

it("rappel envoyé avant cette version, sans clé : reconnu à son titre", async () => {
  await late("Ancien");
  await pass();
  await db.update(D).set({ payload: null });
  expect(await pass()).toEqual([0, 0]);
  await later(8);
  expect(await pass()).toEqual([1, 1]);
  expect(await unread()).toEqual(both("Ancien"));
});
