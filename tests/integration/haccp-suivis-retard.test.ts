import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { addCoolingPoint, cancelCoolingPoint, finishCooling, startCooling } from "@/lib/services/haccp/haccp-cooling";
import {
  cancelProductTemperature,
  finishProductTemperature,
  startProductTemperature,
} from "@/lib/services/haccp/haccp-trace-temperatures";
import { RUNNING_LATE_KINDS, runRunningLateAlerts } from "@/lib/services/haccp/haccp-suivis-retard";
import { settleSolvedAlerts } from "@/lib/services/core/notification-settle";
import { makeTenant, resetTestDatabase } from "./helpers";

/** C01-296 : refroidissement hors délai ou suivi jamais terminé, signalés une seule fois et réglés avec la mesure. */
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const N = schema.notifications;
const now = new Date();
const plus = (min: number) => new Date(now.getTime() + min * 60_000);
const alerts = async (id: string) =>
  (
    await db
      .select()
      .from(N)
      .where(inArray(N.kind, [...RUNNING_LATE_KINDS]))
  ).filter((n) => n.href?.endsWith(`#suivi-${id}`));
const cooling = (productLabel: string) =>
  startCooling(A.ctx, { establishmentId: est, productLabel, temperature: "70" });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Suivis");
  const co = await createCompany(A.ctx, { legalName: "Suivis SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Suivis Paris" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("C01-296 : suivis de température en retard", () => {
  it("une seule alerte une fois le délai passé, réglée par la mesure de fin", async () => {
    const c = await cooling("Sauce fictive");
    await runRunningLateAlerts(plus(110));
    expect(await alerts(c.id)).toHaveLength(0);
    expect((await runRunningLateAlerts(plus(125))).sent).toBe(1);
    expect((await runRunningLateAlerts(plus(140))).sent).toBe(0);
    const [a] = await alerts(c.id);
    expect([a!.kind, a!.readAt]).toEqual(["refroidissement_hors_delai", null]);
    expect(a!.title).toContain("Sauce fictive");
    await settleSolvedAlerts();
    expect((await alerts(c.id))[0]!.readAt).toBeNull();
    await finishCooling(
      A.ctx,
      { id: c.id, temperature: "20", correctiveAction: "Produit jeté, équipe prévenue" },
      plus(145),
    );
    expect((await alerts(c.id))[0]!.readAt).not.toBeNull();
  });
  it("passé sous la cible à temps : il manque seulement la mesure de fin", async () => {
    const c = await cooling("Riz fictif");
    await addCoolingPoint(A.ctx, { id: c.id, temperature: "8" }, plus(90));
    await runRunningLateAlerts(plus(130));
    expect((await alerts(c.id)).map((x) => x.kind)).toEqual(["suivi_a_terminer"]);
    await cancelProductTemperature(A.ctx, c.id, "saisi en double");
    expect((await alerts(c.id))[0]!.readAt).not.toBeNull();
  });
  it("la mesure sous la cible est annulée : l'alerte « délai dépassé » part enfin (C16-283)", async () => {
    const c = await cooling("Bouillon fictif");
    await addCoolingPoint(A.ctx, { id: c.id, temperature: "30" }, plus(60));
    await addCoolingPoint(A.ctx, { id: c.id, temperature: "8" }, plus(90));
    await runRunningLateAlerts(plus(130));
    const points = await db
      .select()
      .from(schema.productTemperaturePoints)
      .where(eq(schema.productTemperaturePoints.productTemperatureId, c.id));
    const point = (t: number) => points.find((p) => Number(p.temperature) === t)!.id;
    // Une mesure qui ne prouvait rien : l'alerte reste telle quelle.
    await cancelCoolingPoint(A.ctx, point(30), "saisie en double");
    expect((await runRunningLateAlerts(plus(145))).sent).toBe(0);
    expect((await alerts(c.id)).map((x) => [x.kind, !!x.readAt])).toEqual([["suivi_a_terminer", false]]);
    await cancelCoolingPoint(A.ctx, point(8), "mauvais produit");
    expect((await runRunningLateAlerts(plus(160))).sent).toBe(1);
    expect((await runRunningLateAlerts(plus(175))).sent).toBe(0);
    const unread = (await alerts(c.id)).filter((x) => !x.readAt);
    expect(unread.map((x) => x.kind)).toEqual(["refroidissement_hors_delai"]);
  });
  it("remise en température oubliée : signalée après deux heures ; un suivi vieux de plus d'un jour ne sonne pas", async () => {
    const r = await startProductTemperature(A.ctx, {
      establishmentId: est,
      kind: "remise_en_temperature",
      productLabel: "Gratin fictif",
      temperature: "4",
    });
    await runRunningLateAlerts(plus(24 * 60 + 5));
    expect(await alerts(r.id)).toHaveLength(0);
    await runRunningLateAlerts(plus(125));
    const [a] = await alerts(r.id);
    expect(a!.href).toBe(`/haccp/temperatures-produit?e=${est}#suivi-${r.id}`);
    // Terminé autrement que par l'écran : la passe du planificateur règle l'alerte.
    await db
      .update(schema.productTemperatures)
      .set({ cancelledAt: new Date(), cancelledBy: A.userId, cancelReason: "essai" })
      .where(and(eq(schema.productTemperatures.id, r.id)));
    await settleSolvedAlerts();
    expect((await alerts(r.id))[0]!.readAt).not.toBeNull();
  });

  it("personne pour recevoir l'alerte : elle n'est pas notée comme dite, et part dès que quelqu'un revient (C16-207)", async () => {
    const c = await cooling("Fumet fictif");
    await db.update(schema.users).set({ disabledAt: new Date() });
    expect((await runRunningLateAlerts(plus(125))).sent).toBe(0);
    await db.update(schema.users).set({ disabledAt: null });
    expect((await runRunningLateAlerts(plus(140))).sent).toBe(1);
    expect(await alerts(c.id)).toHaveLength(1);
  });

  it("heure de mesure antérieure au départ (horloge de l'appareil fausse) : l'heure du serveur compte (C01-322)", async () => {
    const s = await startProductTemperature(A.ctx, {
      establishmentId: est,
      kind: "remise_en_temperature",
      productLabel: "Sauce fictive",
      temperature: "4",
    });
    const f = await finishProductTemperature(A.ctx, { id: s.id, temperature: "70" }, plus(-30));
    expect(f.minutes).toBeGreaterThanOrEqual(0);
    expect(f.endAt!.getTime()).toBeGreaterThanOrEqual(s.startAt.getTime());
  });
});
