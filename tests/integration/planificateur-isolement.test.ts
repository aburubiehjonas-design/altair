import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { runCorrectiveReminders } from "@/lib/services/haccp/haccp-corrective-rappels";
import { runPestReminders, saveContract } from "@/lib/services/haccp/pest-control";
import { runDeliveryAlerts } from "@/lib/services/purchasing/delivery-alerts";
import { createSupplier } from "@/lib/services/purchasing/purchases-fournisseurs";
import { makeTenant, resetTestDatabase } from "./helpers";

// Audit 360° C12-026 et C12-027 : une panne chez un restaurant n'arrête pas la tâche pour les suivants, et une alerte dont
// l'envoi échoue repart au passage suivant. La panne est simulée par la base, pour le seul restaurant A. Données fictives.
type Tenant = Awaited<ReturnType<typeof makeTenant>>;
const T: { t: Tenant; est: string }[] = [];

beforeAll(async () => {
  await resetTestDatabase();
  vi.spyOn(console, "error").mockImplementation(() => {});
  for (const nom of ["Panne", "Voisin"]) {
    const t = await makeTenant(nom);
    const co = await createCompany(t.ctx, { legalName: `${nom} SAS` });
    T.push({ t, est: (await createEstablishment(t.ctx, { companyId: co.id, name: `${nom} Paris` })).id });
  }
});
afterAll(async () => {
  vi.restoreAllMocks();
  await pool.end();
});

/** `table` refuse toute nouvelle ligne du restaurant A pendant `run`. */
async function enPanne(table: string, run: () => Promise<void>) {
  const org = T[0]!.t.org.id;
  await db.execute(
    sql.raw(
      `CREATE FUNCTION zz_panne() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.organization_id = '${org}' THEN RAISE EXCEPTION 'panne simulée'; END IF; RETURN NEW; END $$`,
    ),
  );
  await db.execute(
    sql.raw(`CREATE TRIGGER zz_panne BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION zz_panne()`),
  );
  try {
    await run();
  } finally {
    await db.execute(sql.raw(`DROP TRIGGER zz_panne ON ${table}`));
    await db.execute(sql.raw(`DROP FUNCTION zz_panne()`));
  }
}
const alertes = (i: number, kind: string) =>
  db.$count(
    schema.notifications,
    and(eq(schema.notifications.userId, T[i]!.t.userId), eq(schema.notifications.kind, kind)),
  );

describe("tâches automatiques : un restaurant en panne", () => {
  it("nuisibles : le voisin est prévenu, l'étape signale la panne, puis A l'est à son tour", async () => {
    for (const { t, est } of T)
      await saveContract(t.ctx, null, {
        establishmentId: est,
        providerName: "Prestataire fictif",
        visitsPerYear: "12",
        startsOn: "2025-01-01",
        endsOn: "2026-06-30",
      });
    const CA = schema.haccpCorrectiveActions;
    const n = (i: number) => db.$count(CA, eq(CA.organizationId, T[i]!.t.org.id));
    const now = new Date("2026-12-10T10:00:00Z");
    await enPanne("haccp_corrective_actions", async () => {
      await expect(runPestReminders(now)).rejects.toThrow("1 sur 2 en échec");
    });
    expect([await n(0), await n(1)]).toEqual([0, 2]);
    expect((await runPestReminders(now)).opened).toBe(2);
  });

  it("écarts HACCP ouverts : la relance non partie repart au passage suivant", async () => {
    const now = new Date("2026-12-10T14:00:00Z");
    await db.update(schema.haccpCorrectiveActions).set({ detectedAt: new Date("2026-12-10T10:00:00Z") });
    await enPanne("notifications", async () => {
      await expect(runCorrectiveReminders(now)).rejects.toThrow("1 sur 2 en échec");
    });
    expect([await alertes(0, "ecart_en_retard"), await alertes(1, "ecart_en_retard")]).toEqual([0, 1]);
    expect((await runCorrectiveReminders(now)).establishments).toBe(1);
    expect(await alertes(0, "ecart_en_retard")).toBe(1);
  });

  it("livraison du jour : l'alerte non partie repart au passage suivant, sans doublon chez le voisin", async () => {
    for (const { t, est } of T) {
      const s = await createSupplier(t.ctx, { name: "Crèmerie fictive" });
      await db.insert(schema.purchaseOrders).values({
        organizationId: t.org.id,
        establishmentId: est,
        supplierId: s.id,
        number: "BC-2026-0001",
        status: "sent",
        expectedDate: "2026-12-21",
        createdBy: t.userId,
      });
    }
    const now = new Date("2026-12-21T08:00:00Z");
    await enPanne("notifications", async () => {
      await expect(runDeliveryAlerts(now)).rejects.toThrow("1 sur 2 en échec");
    });
    expect([await alertes(0, "livraison_du_jour"), await alertes(1, "livraison_du_jour")]).toEqual([0, 1]);
    expect(await runDeliveryAlerts(now)).toEqual({ due: 1, late: 0 });
    expect([await alertes(0, "livraison_du_jour"), await alertes(1, "livraison_du_jour")]).toEqual([1, 1]);
  });
});
