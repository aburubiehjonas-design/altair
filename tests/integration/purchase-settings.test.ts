import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { getPurchaseControl, savePurchaseControl } from "@/lib/services/purchasing/purchase-settings";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let e1: string, e2: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Reglage");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Réglage SAS" });
  e1 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Réglage Paris" })).id;
  e2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Réglage Lyon" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("Seuils d'achat (ADR-090)", () => {
  it("défaut du cahier des charges : 5 % sur 90 jours, tolérance de réception non réglée", async () => {
    const c = await getPurchaseControl(A.ctx, null);
    expect(c.own).toBeNull();
    expect(c.effective).toMatchObject({ riseThresholdPct: "5", riseWindowDays: 90, receptionTolerancePct: null });
    expect(c.effective.origin).toMatchObject({
      riseThresholdPct: "cahier_des_charges",
      riseWindowDays: "cahier_des_charges",
    });
  });

  it("établissement > organisation > défaut, champ par champ ; virgule acceptée ; audité", async () => {
    await savePurchaseControl(A.ctx, {
      establishmentId: null,
      riseThresholdPct: "8,5",
      riseWindowDays: "60",
      receptionTolerancePct: "",
    });
    await savePurchaseControl(A.ctx, {
      establishmentId: e1,
      riseThresholdPct: "",
      riseWindowDays: "",
      receptionTolerancePct: "2",
    });
    const p = (await getPurchaseControl(A.ctx, e1)).effective;
    expect([p.riseThresholdPct, p.riseWindowDays, p.receptionTolerancePct]).toEqual(["8.5", 60, "2"]);
    expect(p.origin).toMatchObject({
      riseThresholdPct: "organisation",
      riseWindowDays: "organisation",
      receptionTolerancePct: "etablissement",
    });
    expect((await getPurchaseControl(A.ctx, e2)).effective.receptionTolerancePct).toBeNull();
    // Mise à jour (upsert) : une seule ligne par niveau.
    await savePurchaseControl(A.ctx, {
      establishmentId: e1,
      riseThresholdPct: "12",
      riseWindowDays: "",
      receptionTolerancePct: "2",
    });
    const rows = await db
      .select()
      .from(schema.purchaseControlSettings)
      .where(
        and(
          eq(schema.purchaseControlSettings.organizationId, A.ctx.organizationId),
          eq(schema.purchaseControlSettings.establishmentId, e1),
        ),
      );
    expect(rows).toHaveLength(1);
    expect((await getPurchaseControl(A.ctx, e1)).effective.origin.riseThresholdPct).toBe("etablissement");
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.organizationId, A.ctx.organizationId),
          eq(schema.auditLog.action, "purchase_settings.update"),
        ),
      );
    expect(audit).toHaveLength(3);
    // Vider l'organisation : retour au cahier des charges.
    await savePurchaseControl(A.ctx, {
      establishmentId: null,
      riseThresholdPct: "",
      riseWindowDays: "",
      receptionTolerancePct: "",
    });
    expect((await getPurchaseControl(A.ctx, e2)).effective.origin.riseThresholdPct).toBe("cahier_des_charges");
  });

  it("bornes contrôlées sans flottant", async () => {
    await expect(savePurchaseControl(A.ctx, { establishmentId: null, riseThresholdPct: "0" })).rejects.toThrow(
      /entre 0 \(exclu\) et 100/,
    );
    await expect(savePurchaseControl(A.ctx, { establishmentId: null, riseThresholdPct: "100.01" })).rejects.toThrow();
    await expect(savePurchaseControl(A.ctx, { establishmentId: null, riseThresholdPct: "abc" })).rejects.toThrow(
      /nombre attendu/,
    );
    await expect(savePurchaseControl(A.ctx, { establishmentId: null, riseWindowDays: "6" })).rejects.toThrow(
      /entre 7 et 365/,
    );
    await expect(savePurchaseControl(A.ctx, { establishmentId: null, receptionTolerancePct: "51" })).rejects.toThrow(
      /entre 0 et 50/,
    );
  });

  it("droits : responsable restreint limité à ses établissements, jamais l'organisation ; autre organisation refusée", async () => {
    const restricted: AccessContext = { ...A.ctx, role: "manager", establishmentIds: [e1] };
    await expect(savePurchaseControl(restricted, { establishmentId: null, riseThresholdPct: "30" })).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(savePurchaseControl(restricted, { establishmentId: e2, riseThresholdPct: "30" })).rejects.toThrow(
      PermissionDeniedError,
    );
    await savePurchaseControl(restricted, { establishmentId: e1, riseThresholdPct: "30" });
    await expect(getPurchaseControl(restricted, e2)).rejects.toThrow(PermissionDeniedError);
    const viewer: AccessContext = { ...A.ctx, role: "viewer" };
    expect((await getPurchaseControl(viewer, e1)).effective.riseThresholdPct).toBe("30");
    await expect(savePurchaseControl(viewer, { establishmentId: e1, riseThresholdPct: "10" })).rejects.toThrow(
      PermissionDeniedError,
    );
    await expect(savePurchaseControl(B.ctx, { establishmentId: e1, riseThresholdPct: "10" })).rejects.toThrow();
    expect((await getPurchaseControl(B.ctx, null)).effective.origin.riseThresholdPct).toBe("cahier_des_charges");
  });
});

describe("Deux personnes à la fois", () => {
  it("C07-045 : deux personnes sur les mêmes seuils, chacune garde son changement", async () => {
    const vide = { riseThresholdPct: "", riseWindowDays: "", receptionTolerancePct: "", priceTolerancePct: "" };
    await savePurchaseControl(A.ctx, { ...vide, establishmentId: e2, riseThresholdPct: "7" });
    // Page ouverte avant cet enregistrement : seule la fenêtre a été touchée.
    await savePurchaseControl(
      A.ctx,
      { ...vide, establishmentId: e2, riseWindowDays: "30" },
      db,
      new Set(["riseThresholdPct", "receptionTolerancePct", "priceTolerancePct", "requireCustomerRef"]),
    );
    const own = (await getPurchaseControl(A.ctx, e2)).own!;
    expect([Number(own.riseThresholdPct), own.riseWindowDays]).toEqual([7, 30]);
    // Champ vidé exprès : la valeur est bien retirée.
    await savePurchaseControl(A.ctx, { ...vide, establishmentId: e2 });
    expect((await getPurchaseControl(A.ctx, e2)).own!.riseThresholdPct).toBeNull();
  });
});
