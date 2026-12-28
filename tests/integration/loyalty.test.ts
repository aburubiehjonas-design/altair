import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { anonymizeCustomer } from "@/lib/services/reservations/customers-effacement";
import { createCustomer, setConsent } from "@/lib/services/reservations/customers";
import { mergeCustomers } from "@/lib/services/reservations/customers-doublons";
import {
  adjustLoyalty,
  customerLoyalty,
  getProgram,
  loyaltyOverview,
  redeemReward,
  saveProgram,
} from "@/lib/services/marketing/loyalty";
import { segmentCounts } from "@/lib/services/marketing/marketing";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string;
const TODAY = "2026-11-30";
const ids: Record<string, string> = {};

async function visit(customerId: string, day: string, status = "terminee", establishmentId = est) {
  const at = new Date(`${day}T19:00:00Z`);
  await db.insert(schema.reservations).values({
    organizationId: A.ctx.organizationId,
    establishmentId,
    customerId,
    day,
    time: "20:00",
    startsAt: at,
    endsAt: new Date(at.getTime() + 7_200_000),
    covers: 2,
    status,
    name: "Client test",
    createdBy: A.ctx.userId,
  });
}

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Fidelite");
  B = await makeTenant("Autre");
  const co = await createCompany(A.ctx, { legalName: "Bistrot SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Le Bistrot" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "La Cave" })).id;
  for (const [k, extra] of [
    ["lea", { firstName: "Léa", email: "lea.fid@example.com" }],
    ["marc", { firstName: "Marc", email: "marc.fid@example.com" }],
    ["zoe", { firstName: "Zoé" }],
  ] as const) {
    ids[k] = (await createCustomer(A.ctx, { lastName: `Fid ${k}`, ...extra })).id;
  }
  await setConsent(A.ctx, ids.lea!, { email: true, sms: false, source: "ecrit" });
  await setConsent(A.ctx, ids.marc!, { email: true, sms: false, source: "ecrit" });
  // Léa : 5 visites honorées, 1 non-venue, 1 avant le début du programme, 1 future, 1 dans l'autre établissement.
  for (const d of ["2026-09-01", "2026-09-15", "2026-10-01", "2026-10-15", "2026-11-01"]) await visit(ids.lea!, d);
  await visit(ids.lea!, "2026-11-10", "no_show");
  await visit(ids.lea!, "2026-05-01");
  await visit(ids.lea!, "2026-12-20", "confirmee");
  await visit(ids.lea!, "2026-11-02", "terminee", est2);
  // Marc : 3 visites.
  for (const d of ["2026-10-02", "2026-10-20", "2026-11-03"]) await visit(ids.marc!, d, "arrivee");
});
afterAll(async () => {
  await pool.end();
});

describe("programme de fidélité", () => {
  it("règle : droits, bornes, périmètre et audit", async () => {
    const rule = {
      establishmentId: est,
      active: true,
      visitsPerReward: 4,
      rewardLabel: "Dessert offert",
      startsOn: "2026-08-01",
    };
    await expect(saveProgram({ ...A.ctx, role: "viewer" }, rule)).rejects.toThrow(PermissionDeniedError);
    await expect(saveProgram(B.ctx, rule)).rejects.toThrow(PermissionDeniedError);
    await expect(saveProgram(A.ctx, { ...rule, visitsPerReward: 1 })).rejects.toThrow(/2 visites au moins/);
    await expect(saveProgram(A.ctx, { ...rule, rewardLabel: "" })).rejects.toThrow(/récompense/);
    await saveProgram(A.ctx, rule);
    await saveProgram(A.ctx, { ...rule, visitsPerReward: 5 });
    expect(await getProgram(A.ctx, est)).toMatchObject({
      visitsPerReward: 5,
      rewardLabel: "Dessert offert",
      active: true,
    });
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.organizationId, A.ctx.organizationId),
          eq(schema.auditLog.entityType, "loyalty_program"),
        ),
      );
    expect(audit.map((a) => a.action).sort()).toEqual(["loyalty.program.create", "loyalty.program.update"]);
  });

  it("compte les seules visites honorées de l'établissement depuis le départ", async () => {
    const o = await loyaltyOverview(A.ctx, est, TODAY);
    const lea = o.members.find((m) => m.customerId === ids.lea)!;
    expect(lea).toMatchObject({ visits: 5, state: { available: 1, progress: 0, toNext: 5 } });
    expect(o.members.find((m) => m.customerId === ids.marc)!.state).toMatchObject({ available: 0, progress: 3 });
    expect(o.members.some((m) => m.customerId === ids.zoe)).toBe(false);
    expect(o.totals).toMatchObject({ members: 2, rewardsAvailable: 1, oneVisitAway: 0, rewardsLast30Days: 0 });
    // L'autre établissement n'a pas de programme : aucune carte pour lui.
    expect((await customerLoyalty(A.ctx, ids.lea!, TODAY)).map((l) => l.establishment)).toEqual(["Le Bistrot"]);
  });

  it("segments de campagne : récompense à offrir, à une visite", async () => {
    await adjustLoyalty(
      A.ctx,
      { establishmentId: est, customerId: ids.marc!, visits: 1, reason: "Visite sans réservation" },
      TODAY,
    );
    expect(await segmentCounts(A.ctx, est, TODAY)).toMatchObject({ recompense: 1, presque: 1 });
    expect(await segmentCounts(A.ctx, est2, TODAY)).toMatchObject({ recompense: 0, presque: 0 });
  });

  it("remise d'une récompense : retire N visites, refusée sans solde, tracée", async () => {
    await expect(
      redeemReward({ ...A.ctx, role: "viewer" }, { establishmentId: est, customerId: ids.lea! }, TODAY),
    ).rejects.toThrow(PermissionDeniedError);
    await expect(redeemReward(B.ctx, { establishmentId: est, customerId: ids.lea! }, TODAY)).rejects.toThrow(
      PermissionDeniedError,
    );
    const r = await redeemReward(A.ctx, { establishmentId: est, customerId: ids.lea! }, TODAY);
    expect(r.event).toMatchObject({ kind: "recompense", visits: -5, label: "Dessert offert" });
    expect(r.remaining).toMatchObject({ available: 0, toNext: 5 });
    await expect(redeemReward(A.ctx, { establishmentId: est, customerId: ids.lea! }, TODAY)).rejects.toThrow(
      /Pas encore de récompense/,
    );
    await expect(redeemReward(A.ctx, { establishmentId: est2, customerId: ids.lea! }, TODAY)).rejects.toThrow(
      /Aucun programme/,
    );
    const [card] = await customerLoyalty(A.ctx, ids.lea!, TODAY);
    expect(card!.history.map((h) => h.kind)).toEqual(["recompense"]);
    expect((await loyaltyOverview(A.ctx, est, TODAY)).totals!.rewardsLast30Days).toBe(1);
  });

  it("ajustement : borné, motivé, jamais de solde négatif ; pause bloque les mouvements", async () => {
    await expect(
      adjustLoyalty(A.ctx, { establishmentId: est, customerId: ids.lea!, visits: 0, reason: "rien" }, TODAY),
    ).rejects.toThrow(/nul/);
    await expect(
      adjustLoyalty(A.ctx, { establishmentId: est, customerId: ids.lea!, visits: 30, reason: "beaucoup" }, TODAY),
    ).rejects.toThrow(/20 visites/);
    await expect(
      adjustLoyalty(A.ctx, { establishmentId: est, customerId: ids.lea!, visits: 2, reason: "" }, TODAY),
    ).rejects.toThrow(/Motif/);
    await expect(
      adjustLoyalty(A.ctx, { establishmentId: est, customerId: ids.lea!, visits: -1, reason: "Erreur" }, TODAY),
    ).rejects.toThrow(/négatif/);
    await saveProgram(A.ctx, {
      establishmentId: est,
      active: false,
      visitsPerReward: 5,
      rewardLabel: "Dessert offert",
      startsOn: "2026-08-01",
    });
    await expect(
      adjustLoyalty(A.ctx, { establishmentId: est, customerId: ids.marc!, visits: 1, reason: "Visite" }, TODAY),
    ).rejects.toThrow(/pause/);
    expect(await segmentCounts(A.ctx, est, TODAY)).toMatchObject({ recompense: 0, presque: 0 });
    await saveProgram(A.ctx, {
      establishmentId: est,
      active: true,
      visitsPerReward: 5,
      rewardLabel: "Dessert offert",
      startsOn: "2026-08-01",
    });
  });

  it("fusion de fiches : les mouvements suivent ; anonymisation : plus de carte", async () => {
    const dup = (await createCustomer(A.ctx, { lastName: "Fid zoe", firstName: "Zoé bis" })).id;
    await visit(dup, "2026-11-05");
    await adjustLoyalty(
      A.ctx,
      { establishmentId: est, customerId: dup, visits: 2, reason: "Carte papier reprise" },
      TODAY,
    );
    await mergeCustomers(A.ctx, ids.zoe!, dup);
    const [card] = await customerLoyalty(A.ctx, ids.zoe!, TODAY);
    expect(card).toMatchObject({ visits: 1, adjustments: 2, state: { progress: 3 } });
    await anonymizeCustomer(A.ctx, ids.zoe!);
    expect(await customerLoyalty(A.ctx, ids.zoe!, TODAY)).toEqual([]);
    expect((await loyaltyOverview(A.ctx, est, TODAY)).members.some((m) => m.customerId === ids.zoe)).toBe(false);
    await expect(
      adjustLoyalty(A.ctx, { establishmentId: est, customerId: ids.zoe!, visits: 1, reason: "Visite" }, TODAY),
    ).rejects.toThrow(/anonymisée/);
  });

  it("isolement : une autre organisation ne voit rien", async () => {
    await expect(loyaltyOverview(B.ctx, est, TODAY)).rejects.toThrow(PermissionDeniedError);
    await expect(customerLoyalty(B.ctx, ids.lea!, TODAY)).rejects.toThrow(/introuvable/);
  });
});
