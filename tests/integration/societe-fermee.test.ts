import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import type { Fetcher } from "@/lib/pennylane/client";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { runAutoSyncs, setAutoSync } from "@/lib/services/account/connect";
import { createTablet, pairTablet, tabletServiceUser } from "@/lib/services/account/tablets";
import { deliverPendingPush, pushToHaccpTablets } from "@/lib/services/core/notification-envois";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { saveNativePushSubscription } from "@/lib/services/core/notification-appareils";
import { savePennylaneToken } from "@/lib/services/finance/pennylane-connexion";
import { runPennylaneChanges } from "@/lib/services/finance/pennylane-changes";
import { clearPublicAllergensCache, publicAllergenMenu, setAllergenPage } from "@/lib/services/haccp/allergen-matrix";
import { createSensor, ingestSensorReading, SensorAuthError } from "@/lib/services/haccp/haccp-sensors";
import { publicVisitForSigning, recordVisit } from "@/lib/services/haccp/pest-control";
import { ensureSignupCode, publicSignup, signupInfo } from "@/lib/services/marketing/loyalty-cards";
import { saveProgram } from "@/lib/services/marketing/loyalty";
import { answerPriceRequest, publicPriceRequest } from "@/lib/services/purchasing/price-requests-reponses";
import { createPriceRequest, sendPriceRequest } from "@/lib/services/purchasing/price-requests";
import { createProduct } from "@/lib/services/purchasing/products";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { getOnlineSettings, publicBookingPage, saveOnlineSettings } from "@/lib/services/reservations/online-booking";
import { createDefaultServices } from "@/lib/services/reservations/reservations-services";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * Audit 360°, chantier 13, tour 13 (C13-051, C13-052) : une société suspendue ou supprimée n'a plus de membre connecté. Ses
 * liens publics n'enregistrent plus rien, et les tâches automatiques ne lisent plus ses comptes reliés. Données fictives.
 */
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const NOW = new Date("2026-12-01T09:00:00Z");
const TODAY = "2026-12-01";
let calls = 0;
const pennylane: Fetcher = async () => {
  calls++;
  return { status: 503, headers: { get: () => null }, text: async () => "{}" };
};

type State = { suspendedAt: Date | null; deletedAt: Date | null };
const OPEN: State = { suspendedAt: null, deletedAt: null };
const set = (v: State) => db.update(schema.organizations).set(v).where(eq(schema.organizations.id, A.org.id));
/** Le lien marche quand la société est ouverte, plus quand elle est suspendue ou supprimée, et de nouveau à la réouverture. */
async function closesWith(isOpen: () => Promise<boolean>) {
  expect(await isOpen()).toBe(true);
  await set({ ...OPEN, suspendedAt: NOW });
  expect(await isOpen()).toBe(false);
  await set({ ...OPEN, deletedAt: NOW });
  expect(await isOpen()).toBe(false);
  await set(OPEN);
  expect(await isOpen()).toBe(true);
}
const works = (p: Promise<unknown>) =>
  p.then(
    () => true,
    () => false,
  );

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Fermee", "owner", ["haccp", "rh", "achats", "marketing"]);
  const co = await createCompany(A.ctx, { legalName: "Fermée SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("société suspendue ou supprimée : liens publics", () => {
  it("réservation en ligne", async () => {
    await createDefaultServices(A.ctx, est, { serviceCapacity: 40 });
    await saveOnlineSettings(A.ctx, {
      establishmentId: est,
      enabled: true,
      maxCovers: 6,
      autoConfirm: false,
      leadMinutes: 120,
      days: 30,
      message: "",
    });
    const token = (await getOnlineSettings(A.ctx, est)).token!;
    await closesWith(async () => !!(await publicBookingPage(token, NOW)));
  });

  it("inscription à la carte de fidélité : aucune fiche client créée", async () => {
    await saveProgram(A.ctx, {
      establishmentId: est,
      active: true,
      visitsPerReward: 4,
      rewardLabel: "Dessert offert",
      startsOn: "2026-06-01",
    });
    const code = await ensureSignupCode(A.ctx, est);
    await closesWith(async () => !!(await signupInfo(code)));
    await set({ ...OPEN, suspendedAt: NOW });
    const guest = { firstName: "Léa", lastName: "Test", email: "lea@example.com", phone: "0611223344" };
    await expect(publicSignup(code, guest, { ip: null })).rejects.toThrow(/pas disponible/);
    await set(OPEN);
    expect(await db.select().from(schema.customers).where(eq(schema.customers.organizationId, A.org.id))).toHaveLength(
      0,
    );
  });

  it("demande de prix : ni lue, ni remplie par le fournisseur", async () => {
    const supplierId = (await createSupplier(A.ctx, { name: "Grossiste" })).id;
    const itemId = (
      await createProduct(A.ctx, { name: "Carotte", unit: "kg", category: "food", defaultSupplierId: supplierId })
    ).id;
    const id = await createPriceRequest(
      A.ctx,
      {
        establishmentId: est,
        title: "Légumes",
        replyBy: "2026-12-10",
        lines: [{ itemId, amount: "10" }],
        supplierIds: [supplierId],
      },
      TODAY,
    );
    const [link] = await sendPriceRequest(A.ctx, id, "https://altair.test", { email: false });
    const token = decodeURIComponent(link!.link.split("#jeton=")[1]!);
    await closesWith(() => works(publicPriceRequest(token)));
    const line = (await publicPriceRequest(token)).lines[0]!.id;
    await set({ ...OPEN, suspendedAt: NOW });
    await expect(answerPriceRequest(token, { name: "Marc", prices: { [line]: "2" } })).rejects.toThrow(/plus valable/);
    await set(OPEN);
  });

  it("carte des allergènes et bon de passage nuisibles", async () => {
    const page = await setAllergenPage(A.ctx, est, "activer");
    await closesWith(async () => {
      clearPublicAllergensCache();
      return !!(await publicAllergenMenu(page!.token));
    });
    const { token } = await recordVisit(
      A.ctx,
      { establishmentId: est, visitOn: "2026-11-30", kind: "contrat" },
      { withSignLink: true, now: NOW },
    );
    await closesWith(async () => !!(await publicVisitForSigning(token!, NOW)));
  });
});

describe("société suspendue ou supprimée : sondes de température", () => {
  it("un relevé envoyé par une sonde n'est plus enregistré", async () => {
    const [equipment] = await db
      .insert(schema.equipment)
      .values({
        organizationId: A.org.id,
        establishmentId: est,
        name: "Frigo",
        kind: "refrigerateur",
        tempTracked: true,
        tempMin: "0",
        tempMax: "4",
        createdBy: A.userId,
      })
      .returning({ id: schema.equipment.id });
    const { token } = await createSensor(A.ctx, { equipmentId: equipment!.id, name: "Sonde" });
    const send = () => ingestSensorReading(token, { temperature: 3 });
    await closesWith(() => works(send()));
    await set({ ...OPEN, suspendedAt: NOW });
    await expect(send()).rejects.toBeInstanceOf(SensorAuthError);
    await set(OPEN);
  });
});

describe("société suspendue ou supprimée : tâches automatiques", () => {
  it("compte Pennylane relié : aucune lecture tant que la société est fermée", async () => {
    const me: Fetcher = async () => ({
      status: 200,
      headers: { get: () => null },
      text: async () => JSON.stringify({ company: { id: 7, name: "Fermée SAS" } }),
    });
    await savePennylaneToken(A.ctx, est, "pl_test_fermee_0123456789abcd", db, me);
    const IC = schema.integrationConnections;
    const [c] = await db
      .select()
      .from(IC)
      .where(and(eq(IC.organizationId, A.org.id), eq(IC.provider, "pennylane")));
    await setAutoSync(A.ctx, "pennylane", est, { enabled: true, intervalHours: 6 });
    const due = new Date(Date.now() + 7 * 3_600_000);
    await db
      .update(IC)
      .set({ nextSyncAt: NOW, publicConfig: { ...(c!.publicConfig as object), changesSince: NOW.toISOString() } })
      .where(eq(IC.id, c!.id));
    for (const closed of [
      { ...OPEN, suspendedAt: NOW },
      { ...OPEN, deletedAt: NOW },
    ]) {
      await set(closed);
      await runPennylaneChanges(due, db, pennylane);
      expect(await runAutoSyncs(due, db, pennylane)).toEqual({ ok: 0, failed: 0 });
    }
    expect(calls).toBe(0);
    await set(OPEN);
    await runAutoSyncs(due, db, pennylane);
    expect(calls).toBeGreaterThan(0);
  });

  it("alertes : rien de nouveau, et ce qui attendait n'arrive plus sur les téléphones ni les tablettes", async () => {
    const note = { category: "commandes", kind: "essai", title: "Livraison en retard" } as const;
    await set({ ...OPEN, suspendedAt: NOW });
    expect(await dispatchNotification(db, A.org.id, [A.userId], note)).toMatchObject({ inApp: 0, push: 0 });
    await set(OPEN);
    expect((await dispatchNotification(db, A.org.id, [A.userId], { ...note, title: "Autre" })).inApp).toBe(1);

    const t = await createTablet(A.ctx, { establishmentId: est, mode: "haccp", name: "Cuisine" });
    await pairTablet(t.code, new Date());
    const user = (await tabletServiceUser(t.id))!;
    await saveNativePushSubscription(
      { ...A.ctx, userId: user },
      { platform: "android", token: `${"a".repeat(20)}:APA91b${"x".repeat(140)}`, app: "haccp" },
    );
    expect(await pushToHaccpTablets(db, A.org.id, est, { title: "Frigo : 9 °C hors plage" })).toBe(1);
    await set({ ...OPEN, suspendedAt: NOW });
    await deliverPendingPush(db, new Date());
    const D = schema.notificationDeliveries;
    const [d] = await db
      .select({ status: D.status, error: D.error })
      .from(D)
      .where(and(eq(D.organizationId, A.org.id), eq(D.title, "Frigo : 9 °C hors plage")));
    expect(d).toEqual({ status: "echec", error: "Accès retiré avant l'envoi." });
    await set(OPEN);
  });
});
