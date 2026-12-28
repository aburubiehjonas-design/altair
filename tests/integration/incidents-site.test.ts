import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq, isNull } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { PlatformAccessError } from "@/lib/services/platform/platform";
import { listIncidents, noteSchedulerPass, recordIncidents } from "@/lib/services/platform/platform-incidents";
import { makeTenant, resetTestDatabase } from "./helpers";

// Audit 360° chantier 14 (C14-025). Aucune mesure réelle : contrôles fictifs.
let A: Awaited<ReturnType<typeof makeTenant>>;
let R: Awaited<ReturnType<typeof makeTenant>>;
const T0 = new Date("2026-12-23T08:00:00Z");
const at = (h: number) => new Date(T0.getTime() + h * 3_600_000);
const disk = (status: string) => ({ code: "disque", label: "Disque du serveur", status, detail: `État ${status}` });
const bells = () =>
  withoutTenant(() => db.select().from(schema.notifications).where(eq(schema.notifications.kind, "incident_site")));

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("TEST");
  await db.update(schema.organizations).set({ isTest: true }).where(eq(schema.organizations.id, A.org.id));
  await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, A.userId));
  R = await makeTenant("Bistrot");
});
beforeEach(async () => {
  await db.delete(schema.platformIncidents);
  await withoutTenant(() => db.delete(schema.notifications).where(eq(schema.notifications.kind, "incident_site")));
});
afterAll(async () => {
  await db.delete(schema.platformIncidents);
  await pool.end();
});

describe("incidents du site", () => {
  it("un incident du début à la fin, une seule alerte, à l'administrateur ALTAIR seulement", async () => {
    expect(await recordIncidents([], at(0), [disk("attention")])).toEqual({ started: 1, ended: 0, notified: 1 });
    expect(await recordIncidents([], at(0.25), [disk("attention")])).toEqual({ started: 0, ended: 0, notified: 0 });
    expect((await listIncidents(A.userId, 1, at(1))).open).toBe(1);
    expect((await recordIncidents([], at(2), [disk("ok")])).ended).toBe(1);
    const l = await listIncidents(A.userId, 1, at(3));
    expect(l).toMatchObject({ total: 1, open: 0, last30: 1 });
    expect(l.items[0]).toMatchObject({ status: "attention", startedAt: at(0), endedAt: at(2) });
    // Commencé avant la période mais fini dedans : il compte dans les 30 jours (C14-099).
    expect((await listIncidents(A.userId, 1, at(30 * 24 + 1))).last30).toBe(1);
    expect((await listIncidents(A.userId, 1, at(30 * 24 + 3))).last30).toBe(0);
    const b = await bells();
    expect(b.map((n) => n.userId)).toEqual([A.userId]);
    expect(b[0]!.organizationId).toBe(A.org.id);
  });
  it("rappels arrêtés quatre heures : dit au redémarrage, avec les heures ; une mise en ligne ne dit rien (C16-307)", async () => {
    expect(await noteSchedulerPass(at(0), true)).toBe(false);
    expect(await noteSchedulerPass(at(0.4), true)).toBe(false);
    // Passe très longue : son heure de fin est notée, la suivante n'est pas un arrêt.
    expect(await noteSchedulerPass(at(1.9), false)).toBe(false);
    expect(await noteSchedulerPass(at(2), true)).toBe(false);
    expect(await bells()).toHaveLength(0);
    expect(await noteSchedulerPass(at(6.25), true)).toBe(true);
    const b = await bells();
    expect(b.map((n) => [n.userId, n.title])).toEqual([[A.userId, "Panne : Rappels et envois arrêtés"]]);
    expect(b[0]!.body).toContain("(4 h 15)");
    const l = await listIncidents(A.userId, 1, at(7));
    expect(l).toMatchObject({ total: 1, open: 0 });
    expect(l.items[0]).toMatchObject({ status: "panne", startedAt: at(2), endedAt: at(6.25) });
    expect(await noteSchedulerPass(at(6.5), true)).toBe(false);
  });
  it("un défaut qui revient dans la journée ne resonne pas, une aggravation si", async () => {
    await recordIncidents([], at(0), [disk("attention")]);
    await recordIncidents([], at(1), [disk("ok")]);
    expect((await recordIncidents([], at(2), [disk("attention")])).notified).toBe(0);
    expect((await recordIncidents([], at(3), [disk("panne")])).notified).toBe(1);
    await recordIncidents([], at(4), [disk("ok")]);
    expect((await recordIncidents([], at(5), [disk("panne")])).notified).toBe(0);
    await recordIncidents([], at(6), [disk("ok")]);
    expect((await recordIncidents([], at(40), [disk("panne")])).notified).toBe(1);
  });
  it("une source publique en panne durable ne cache pas la suivante (C14-138)", async () => {
    const src = (...parts: string[]) => ({
      ...{ code: "sources_publiques", label: "Sources publiques", status: "attention" },
      ...{ detail: `Sans réponse : ${parts.join(" ; ")}.`, parts },
    });
    expect((await recordIncidents([], at(0), [src("Que faire à Paris")])).notified).toBe(1);
    expect((await recordIncidents([], at(500), [src("Que faire à Paris")])).notified).toBe(0);
    expect((await recordIncidents([], at(501), [src("Que faire à Paris", "RappelConso")])).notified).toBe(1);
    expect((await recordIncidents([], at(502), [src("Que faire à Paris", "RappelConso")])).notified).toBe(0);
    expect((await bells()).some((b) => b.body?.includes("RappelConso"))).toBe(true);
  });
  it("une tâche automatique ne sonne qu'à la deuxième passe en échec de suite", async () => {
    const failed = [{ name: "rappels", error: "délai dépassé" }];
    expect((await recordIncidents(failed, at(0), [])).notified).toBe(0);
    expect((await recordIncidents(failed, at(0.25), [])).notified).toBe(1);
    expect((await recordIncidents(failed, at(0.5), [])).notified).toBe(0);
  });
  it("une tâche en panne durable n'empêche pas la suivante de sonner (C14-063)", async () => {
    const meteo = { name: "météo", error: "service fermé" };
    const fermetures = { name: "fermetures de compte", error: "1 compte à effacer" };
    await recordIncidents([meteo], at(0), []);
    expect((await recordIncidents([meteo], at(0.25), [])).notified).toBe(1);
    expect(await recordIncidents([meteo, fermetures], at(1), [])).toEqual({ started: 1, ended: 0, notified: 0 });
    expect((await recordIncidents([meteo, fermetures], at(1.25), [])).notified).toBe(1);
    expect(await recordIncidents([meteo], at(1.5), [])).toEqual({ started: 0, ended: 1, notified: 0 });
    expect((await listIncidents(A.userId, 1, at(2))).open).toBe(1);
  });
  it("une tâche faite une fois par jour sonne tout de suite et reste ouverte jusqu'à la prochaine réussite (C12-028)", async () => {
    const failed = [{ name: "contrôle du journal", error: "journal de la plateforme altéré", quotidienne: true }];
    expect((await recordIncidents(failed, at(0), [])).notified).toBe(1);
    expect(await recordIncidents([], at(0.25), [])).toEqual({ started: 0, ended: 0, notified: 0 });
    expect((await listIncidents(A.userId, 1, at(1))).open).toBe(1);
    expect((await recordIncidents([], at(24), [], undefined, ["contrôle du journal"])).ended).toBe(1);
  });
  it("une tâche automatique en échec est relevée puis fermée à la passe suivante", async () => {
    await recordIncidents([{ name: "rappels", error: "délai dépassé" }], at(0), []);
    expect((await listIncidents(A.userId, 1, at(0))).items[0]).toMatchObject({
      label: "Tâche automatique : rappels",
      detail: "délai dépassé",
    });
    await recordIncidents([], at(0.25), []);
    expect(await db.select().from(schema.platformIncidents).where(isNull(schema.platformIncidents.endedAt))).toEqual(
      [],
    );
  });
  it("les vrais contrôles se lisent sans personne connectée", async () => {
    await expect(recordIncidents([], new Date())).resolves.toBeDefined();
  });
  it("un incident terminé depuis plus d'un an est effacé", async () => {
    await recordIncidents([], at(0), [disk("panne")]);
    await recordIncidents([], at(1), [disk("ok")]);
    await recordIncidents([], at(24 * 367), []);
    expect((await listIncidents(A.userId, 1, at(24 * 367))).total).toBe(0);
  });
  it("lecture réservée à l'administrateur ALTAIR", async () => {
    await expect(listIncidents(R.userId)).rejects.toBeInstanceOf(PlatformAccessError);
  });

  it("personne ne reçoit l'alerte : l'incident reste à signaler ; un défaut revenu qui dure finit par sonner (C16-212)", async () => {
    await db.update(schema.users).set({ disabledAt: new Date() }).where(eq(schema.users.id, A.userId));
    expect((await recordIncidents([], at(0), [disk("panne")])).notified).toBe(0);
    await db.update(schema.users).set({ disabledAt: null }).where(eq(schema.users.id, A.userId));
    expect((await recordIncidents([], at(0.25), [disk("panne")])).notified).toBe(1);
    expect((await recordIncidents([], at(0.5), [disk("panne")])).notified).toBe(0);
    await recordIncidents([], at(1), [disk("ok")]);
    expect((await recordIncidents([], at(2), [disk("panne")])).notified).toBe(0);
    expect((await recordIncidents([], at(40), [disk("panne")])).notified).toBe(1);
  });
});
