import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { withTenant } from "@/lib/db/tenant";
import { writeAudit } from "@/lib/services/core/audit";
import { adminJournal } from "@/lib/services/platform/admin-journal";
import { PlatformAccessError, PlatformActionError } from "@/lib/services/platform/platform";
import {
  addPlatformCost,
  deletePlatformCost,
  platformCosts,
  stopPlatformCost,
} from "@/lib/services/platform/platform-costs";
import { makeTenant, resetTestDatabase } from "./helpers";

// Audit 360° chantier 14 (C14-020). Montants fictifs.
let A: Awaited<ReturnType<typeof makeTenant>>;
let R: Awaited<ReturnType<typeof makeTenant>>;
const TODAY = "2026-12-23";
const cost = (o: Partial<Parameters<typeof addPlatformCost>[1]> = {}) => ({
  label: "Serveur fictif",
  category: "serveur",
  amount: "12,50 €",
  period: "mois",
  startedOn: "2026-10-15",
  ...o,
});

beforeAll(async () => {
  await resetTestDatabase();
  await db.delete(schema.platformCosts);
  A = await makeTenant("TEST");
  await db.update(schema.organizations).set({ isTest: true }).where(eq(schema.organizations.id, A.org.id));
  await db.update(schema.users).set({ platformAdmin: true }).where(eq(schema.users.id, A.userId));
  R = await makeTenant("Bistrot");
  await makeTenant("Café");
});
afterAll(async () => {
  await db.delete(schema.platformCosts);
  await pool.end();
});

describe("coûts d'ALTAIR", () => {
  it("réservés à l'administrateur ALTAIR", async () => {
    await expect(platformCosts(R.userId)).rejects.toBeInstanceOf(PlatformAccessError);
    await expect(addPlatformCost(R.userId, cost())).rejects.toBeInstanceOf(PlatformAccessError);
    await expect(stopPlatformCost(R.userId, crypto.randomUUID(), TODAY)).rejects.toBeInstanceOf(PlatformAccessError);
    await expect(deletePlatformCost(R.userId, crypto.randomUUID())).rejects.toBeInstanceOf(PlatformAccessError);
  });

  it("C19-248 : « 1.250 » est refusé, jamais enregistré à 1,25 €", async () => {
    await expect(addPlatformCost(A.userId, cost({ amount: "1.250" }))).rejects.toThrow("Montant invalide");
  });

  it("rien d'enregistré : montants manquants, jamais 0", async () => {
    const c = await platformCosts(A.userId, TODAY);
    expect(c).toMatchObject({ lines: [], total: null, perRestaurant: null, restaurants: 2 });
    expect(c.months.every((m) => m.total === null)).toBe(true);
  });

  it("additionne, répartit par restaurant, garde l'historique après un arrêt", async () => {
    const { id } = await withTenant(R.org.id, () => addPlatformCost(A.userId, cost()));
    await addPlatformCost(A.userId, cost({ label: "Domaine fictif", category: "domaine", amount: "30", period: "an" }));
    let c = await platformCosts(A.userId, TODAY);
    expect(c.total!.toFixed()).toBe("15.00");
    expect(c.perRestaurant!.toFixed()).toBe("7.50");
    await stopPlatformCost(A.userId, id, "2026-11-30");
    c = await platformCosts(A.userId, TODAY);
    expect(c.total!.toFixed()).toBe("2.50");
    expect(c.months.slice(-4).map((m) => m.total?.toFixed() ?? null)).toEqual([null, "8.23", "15.00", "2.50"]);
    expect(c.lines.find((l) => l.id === id)).toMatchObject({ active: false, endedOn: "2026-11-30" });
    expect(c.yearly!.toFixed()).toBe("30.00");
    // Date de fin corrigée, puis coût remis en cours.
    await stopPlatformCost(A.userId, id, "");
    expect((await platformCosts(A.userId, TODAY)).lines.find((l) => l.id === id)).toMatchObject({
      active: true,
      endedOn: null,
    });
    await expect(stopPlatformCost(A.userId, id, "")).rejects.toThrow(/dernier jour payé/);
    expect(await stopPlatformCost(A.userId, id, "2026-11-30")).toEqual({ changed: true });
    // Même date envoyée deux fois : rien de plus au journal (C14-100).
    expect(await stopPlatformCost(A.userId, id, "2026-11-30")).toEqual({ changed: false });
    await expect(stopPlatformCost(A.userId, id, "2026-01-01")).rejects.toThrow(/avant le début/);
    await deletePlatformCost(A.userId, id);
    await expect(deletePlatformCost(A.userId, id)).rejects.toBeInstanceOf(PlatformActionError);
    expect((await platformCosts(A.userId, TODAY)).lines).toHaveLength(1);
    const j = await adminJournal(A.userId, { kind: "site" });
    expect(j.lines.map((l) => [l.label, l.detail])).toEqual([
      ["Coût d'ALTAIR supprimé", "Serveur fictif"],
      ["Coût d'ALTAIR arrêté", "Serveur fictif"],
      ["Coût d'ALTAIR remis en cours", "Serveur fictif"],
      ["Coût d'ALTAIR arrêté", "Serveur fictif"],
      ["Coût d'ALTAIR ajouté", "Domaine fictif"],
      ["Coût d'ALTAIR ajouté", "Serveur fictif"],
    ]);
  });

  it("refuse les saisies impossibles sans rien écrire", async () => {
    const n = (await platformCosts(A.userId, TODAY)).lines.length;
    for (const bad of [
      { amount: "abc" },
      { amount: "-5" },
      { amount: "123456789" },
      { amount: "" },
      { label: " " },
      { category: "voyage" },
      { period: "jour" },
      { startedOn: "2026-02-31" },
    ])
      await expect(addPlatformCost(A.userId, cost(bad))).rejects.toBeInstanceOf(PlatformActionError);
    await expect(stopPlatformCost(A.userId, "x", TODAY)).rejects.toBeInstanceOf(PlatformActionError);
    expect((await platformCosts(A.userId, TODAY)).lines).toHaveLength(n);
  });

  it("consommation : actions et e-mails par restaurant, sans le compte ALTAIR", async () => {
    for (const t of [R, A])
      await writeAudit(db, {
        organizationId: t.org.id,
        userId: t.userId,
        action: "temperature.record",
        entityType: "x",
        source: "web",
      });
    const c = await platformCosts(A.userId, TODAY);
    expect(c.usage).toEqual([{ id: R.org.id, name: "Bistrot", actions: 1, emails: 0 }]);
  });
});
