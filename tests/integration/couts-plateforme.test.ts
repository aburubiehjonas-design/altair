import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { withTenant } from "@/lib/db/tenant";
import { writeAudit } from "@/lib/services/core/audit";
import { adminJournal } from "@/lib/services/platform/admin-journal";
import { PlatformAccessError, PlatformActionError } from "@/lib/services/platform/platform";
import {
  addPlatformCost,
  changePlatformCostPrice,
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

  it("C14-216 : un nouveau prix suit l'ancien sans trou ni jour en double, une seule fois", async () => {
    await db.delete(schema.platformCosts);
    const { id } = await addPlatformCost(A.userId, cost({ amount: "31", startedOn: "2026-10-01" }));
    const change = (o: object = {}) =>
      changePlatformCostPrice(A.userId, id, { amount: "62", from: "2026-12-16", ...o });
    await expect(changePlatformCostPrice(R.userId, id, { amount: "1", from: TODAY })).rejects.toBeInstanceOf(
      PlatformAccessError,
    );
    await expect(change({ from: "2026-10-01" })).rejects.toThrow("commence le 1er octobre 2026");
    await expect(change({ from: "bientôt" })).rejects.toThrow("Date du nouveau prix invalide");
    await expect(change({ amount: "" })).rejects.toThrow("Montant invalide");
    expect(await change({ amount: "31,00" })).toEqual({ changed: false });
    expect(await change()).toEqual({ changed: true });
    // Réponse perdue puis renvoi : rien de plus. Un autre prix sur la ligne arrêtée est refusé.
    expect(await change()).toEqual({ changed: false });
    await expect(change({ amount: "70" })).rejects.toThrow("déjà arrêté");
    const c = await platformCosts(A.userId, TODAY);
    // C14-217 : ce qui est arrêté passe à la fin, même commencé plus récemment.
    await addPlatformCost(A.userId, cost({ label: "Ancien domaine", amount: "0", startedOn: "2025-01-01" }));
    expect((await platformCosts(A.userId, TODAY)).lines.map((l) => [l.startedOn, l.endedOn])).toEqual([
      ["2026-12-16", null],
      ["2025-01-01", null],
      ["2026-10-01", "2026-12-15"],
    ]);
    // 15 jours à 31 € et 16 jours à 62 € par mois de 31 jours.
    expect(c.months.at(-1)!.total!.toFixed()).toBe("47.00");
    expect(c.months.at(-2)!.total!.toFixed()).toBe("31.00");
    const { lines } = await adminJournal(A.userId, {});
    expect(lines.find((l) => l.label === "Prix d'un coût d'ALTAIR changé")?.detail).toMatch(
      /Serveur fictif, 31,00.€ → 62,00.€ par mois/,
    );
    await db.delete(schema.platformCosts);
  });
});
