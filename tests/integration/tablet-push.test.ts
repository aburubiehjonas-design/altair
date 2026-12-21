import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createTablet, pairTablet, renewPairingCode, tabletServiceUser } from "@/lib/services/account/tablets";
import { pushToHaccpTablets, saveNativePushSubscription } from "@/lib/services/core/notification-center";
import { makeTenant, resetTestDatabase } from "./helpers";

// AP2-11 (audit applis, v0.777) : la tablette HACCP appairée reçoit les alertes de sonde de son établissement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, other: string;
const token = (c: string) => c.repeat(20) + ":APA91b" + "x".repeat(140);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("PushTablette");
  const co = await createCompany(A.ctx, { legalName: "Push SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Cuisine A" })).id;
  other = (await createEstablishment(A.ctx, { companyId: co.id, name: "Cuisine B" })).id;
});
afterAll(async () => {
  await pool.end();
});

const pending = async () =>
  db
    .select({ id: schema.notificationDeliveries.id, title: schema.notificationDeliveries.title })
    .from(schema.notificationDeliveries)
    .where(
      and(
        eq(schema.notificationDeliveries.organizationId, A.org.id),
        eq(schema.notificationDeliveries.channel, "push"),
        eq(schema.notificationDeliveries.status, "en_attente"),
      ),
    );

describe("notifications de la tablette HACCP appairée", () => {
  it("jeton rangé sous l'appareil, alerte seulement pour son établissement, plus rien après un nouvel appairage", async () => {
    const t = await createTablet(A.ctx, { establishmentId: est, mode: "haccp", name: "Cuisine" });
    await pairTablet(t.code, new Date(Date.now() - 60_000));
    const u = await tabletServiceUser(t.id);
    expect(u).toBeTruthy();
    await saveNativePushSubscription(
      { ...A.ctx, userId: u! },
      { platform: "android", token: token("a"), app: "haccp" },
    );

    expect(await pushToHaccpTablets(db, A.org.id, other, { title: "Autre cuisine" })).toBe(0);
    expect(await pushToHaccpTablets(db, A.org.id, est, { title: "Frigo : 9 °C hors plage", href: "/haccp" })).toBe(1);
    expect((await pending()).map((r) => r.title)).toEqual(["Frigo : 9 °C hors plage"]);

    // Ré-appairée ailleurs : l'ancien téléphone ne reçoit plus les alertes.
    const again = await renewPairingCode(A.ctx, t.id);
    await pairTablet(again.code, new Date(Date.now() + 60_000));
    expect(await pushToHaccpTablets(db, A.org.id, est, { title: "Après" })).toBe(0);
  });
});
