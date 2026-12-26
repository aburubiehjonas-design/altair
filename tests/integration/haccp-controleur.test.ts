import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createCleaningPreset, cleaningPlan } from "@/lib/services/haccp/haccp-nettoyage-plan";
import { listCleaningRecords, readCleaningPhoto, recordCleaning } from "@/lib/services/haccp/haccp-nettoyage-releves";
import { createReceptionControl } from "@/lib/services/haccp/haccp-livraisons";
import { haccpDailyGrid } from "@/lib/services/haccp/haccp-daily";
import {
  createInspectionShare,
  publicShareView,
  ShareUnavailableError,
} from "@/lib/services/compliance/compliance-share";
import {
  createHaccpShare,
  listHaccpShares,
  publicHaccpShareDossier,
  publicHaccpShareView,
  revokeHaccpShare,
  shareScopeOf,
} from "@/lib/services/haccp/haccp-inspector-share";
import { serviceDay } from "@/lib/haccp/service-time";
import { testPng } from "../fixtures/png";
import { makeTenant, resetTestDatabase } from "./helpers";

/** Journée HACCP (jusqu'à 4 h) : ces tests passent aussi la nuit. */
const T = serviceDay(new Date());
const minus = (n: number) => new Date(Date.parse(`${T}T12:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, cook: AccessContext;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Controleur");
  B = await makeTenant("ControleurVoisin");
  const co = await createCompany(A.ctx, { legalName: "Contrôle SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Brasserie Contrôle" })).id;
  cook = { ...A.ctx, role: "staff" };
  await createCleaningPreset(A.ctx, est);
});
afterAll(async () => {
  await pool.end();
});

describe("photo facultative du nettoyage (v0.263)", () => {
  it("enregistre une photo sur un poste, aucune sur l'autre, et la sert à l'établissement seulement", async () => {
    const tasks = (await cleaningPlan(A.ctx, est))[0]!.tasks;
    const [t1, t2] = [tasks[0]!.id, tasks[1]!.id];
    expect(
      await recordCleaning(cook, { establishmentId: est, taskIds: [t1, t2] }, undefined, { [t1]: testPng() }),
    ).toBe(2);
    const rows = await listCleaningRecords(A.ctx, [est], { from: T, to: T });
    const withPhoto = rows.find((r) => r.record.taskId === t1)!,
      without = rows.find((r) => r.record.taskId === t2)!;
    expect(withPhoto.hasPhoto).toBe(true);
    expect(without.hasPhoto).toBe(false);
    const p = await readCleaningPhoto(A.ctx, withPhoto.record.id);
    expect(p.mime).toBe("image/png");
    await expect(readCleaningPhoto(B.ctx, withPhoto.record.id)).rejects.toThrow(/introuvable/);
    await expect(readCleaningPhoto(A.ctx, without.record.id)).rejects.toThrow(/introuvable/);
    // Ajout seul : la photo ne se modifie ni ne s'efface.
    await expect(
      db.execute(sql`UPDATE cleaning_record_photos SET mime = 'image/jpeg' WHERE record_id = ${withPhoto.record.id}`),
    ).rejects.toThrow();
    await expect(
      db.execute(sql`DELETE FROM cleaning_record_photos WHERE record_id = ${withPhoto.record.id}`),
    ).rejects.toThrow();
  });

  it("refuse un fichier qui n'est pas une image, sans rien enregistrer", async () => {
    const t = (await cleaningPlan(A.ctx, est))[1]!.tasks[0]!.id;
    const before = (await listCleaningRecords(A.ctx, [est], { from: T, to: T })).length;
    await expect(
      recordCleaning(cook, { establishmentId: est, taskIds: [t] }, undefined, {
        [t]: new TextEncoder().encode("pas une image"),
      }),
    ).rejects.toThrow(/JPEG, PNG ou WebP/);
    expect((await listCleaningRecords(A.ctx, [est], { from: T, to: T })).length).toBe(before);
  });
});

describe("tuile « Contrôle à réception » (v0.263)", () => {
  it("sans commande attendue : nombre de contrôles sans objectif ; avec commande : fait sur attendu", async () => {
    const row = async () =>
      (await haccpDailyGrid(A.ctx, est, { days: 1 })).rows.find((r) => r.module === "receptions")!.cells[0]!;
    expect(await row()).toEqual({ done: 0, expected: null });
    await createReceptionControl(cook, {
      establishmentId: est,
      supplierName: "Primeur (fictif)",
      decision: "accepte",
      lines: [{ label: "Salades", category: "viande", temperature: "3", packagingOk: true, labelOk: true }],
    });
    expect(await row()).toEqual({ done: 1, expected: null });
    const [sup] = await db
      .insert(schema.suppliers)
      .values({ organizationId: A.org.id, name: "Boucherie (fictif)", createdBy: A.ctx.userId })
      .returning();
    await db.insert(schema.purchaseOrders).values([
      {
        organizationId: A.org.id,
        establishmentId: est,
        supplierId: sup!.id,
        status: "sent",
        expectedDate: T,
        createdBy: A.ctx.userId,
      },
      {
        organizationId: A.org.id,
        establishmentId: est,
        supplierId: sup!.id,
        status: "confirmed",
        expectedDate: T,
        createdBy: A.ctx.userId,
      },
      {
        organizationId: A.org.id,
        establishmentId: est,
        supplierId: sup!.id,
        status: "draft",
        expectedDate: T,
        createdBy: A.ctx.userId,
      },
    ]);
    expect(await row()).toEqual({ done: 1, expected: 2 });
  });
});

describe("accès contrôleur HACCP (v0.263)", () => {
  const input = (over: Partial<Parameters<typeof createHaccpShare>[1]> = {}) => ({
    establishmentId: est,
    from: minus(30),
    to: T,
    hours: 4,
    label: "DDPP (fictif)",
    authorName: "Dirigeant",
    ...over,
  });

  it("refuse rôle sans droit, autre organisation, période invalide ou future, durée hors liste", async () => {
    await expect(createHaccpShare(cook, input(), T)).rejects.toThrow(PermissionDeniedError);
    await expect(createHaccpShare(B.ctx, input(), T)).rejects.toThrow(PermissionDeniedError);
    await expect(createHaccpShare(A.ctx, input({ to: "2199-01-01" }), T)).rejects.toThrow(/après aujourd'hui/);
    await expect(createHaccpShare(A.ctx, input({ from: T, to: minus(3) }), T)).rejects.toThrow();
    await expect(createHaccpShare(A.ctx, input({ hours: 1000 }), T)).rejects.toThrow(/Durée/);
  });

  it("le contrôleur voit la synthèse HACCP et télécharge le PDF scellé ; tout est tracé", async () => {
    const r = await createHaccpShare(A.ctx, input(), T);
    expect(await shareScopeOf(r.token)).toBe("haccp");
    const v = await publicHaccpShareView(r.token, "203.0.113.9");
    expect(v.establishment).toBe("Brasserie Contrôle");
    expect(v.counts.find((c) => c.label === "Contrôles à réception")).toEqual({
      label: "Contrôles à réception",
      total: 1,
      nonConform: 0,
    });
    expect(v.counts.find((c) => c.label === "Plan de nettoyage")!.total).toBe(2);
    const d = await publicHaccpShareDossier(r.token, "https://altair.test", "203.0.113.9");
    expect(Buffer.from(d.bytes).subarray(0, 5).toString()).toBe("%PDF-");
    const [row] = await db.select().from(schema.inspectionShares).where(eq(schema.inspectionShares.id, r.id));
    expect(row!.accessCount).toBe(2);
    const audits = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, r.id), eq(schema.auditLog.action, "haccp.share_access")));
    expect(audits).toHaveLength(2);
    expect((await listHaccpShares(A.ctx, est)).map((x) => x.state)).toContain("actif");
  });

  it("un accès HACCP n'ouvre jamais le dossier Conformité, et inversement", async () => {
    const h = await createHaccpShare(A.ctx, input(), T);
    await expect(publicShareView(h.token, T, null)).rejects.toThrow(ShareUnavailableError);
    const c = await createInspectionShare(A.ctx, {
      establishmentId: est,
      inspector: "ddpp",
      hours: 4,
      authorName: "Dirigeant",
    });
    await expect(publicHaccpShareView(c.token, null)).rejects.toThrow(ShareUnavailableError);
  });

  it("couper l'accès, l'expiration ou un jeton inconnu le rendent inopérant", async () => {
    const r = await createHaccpShare(A.ctx, input(), T);
    await revokeHaccpShare(A.ctx, est, r.id);
    await expect(publicHaccpShareView(r.token, null)).rejects.toThrow(ShareUnavailableError);
    await expect(revokeHaccpShare(A.ctx, est, r.id)).rejects.toThrow(/déjà coupé/);
    const old = await createHaccpShare(A.ctx, input({ hours: 1 }), T, new Date(Date.now() - 2 * 3_600_000));
    await expect(publicHaccpShareView(old.token, null)).rejects.toThrow(ShareUnavailableError);
    await expect(publicHaccpShareView("x".repeat(43), null)).rejects.toThrow(ShareUnavailableError);
  });

  it("C01-314 : la personne qui a donné l'accès est partie : la liste ne dit plus « Actif »", async () => {
    const r = await createHaccpShare(A.ctx, input(), T);
    const etat = async () => (await listHaccpShares(A.ctx, est)).find((x) => x.id === r.id)!.state;
    expect(await etat()).toBe("actif");
    const [autre] = await db
      .insert(schema.users)
      .values({ email: "parti-controleur@example.test", displayName: "Parti", passwordHash: "x" })
      .returning();
    await db.update(schema.inspectionShares).set({ createdBy: autre!.id }).where(eq(schema.inspectionShares.id, r.id));
    expect(await etat()).toBe("sans_auteur");
    await expect(publicHaccpShareView(r.token, null)).rejects.toThrow(ShareUnavailableError);
    await revokeHaccpShare(A.ctx, est, r.id);
    expect(await etat()).toBe("revoque");
  });

  it("C01-315 : dix liens d'un autre module n'empêchent pas l'accès HACCP ; dix accès HACCP, si", async () => {
    await db.update(schema.inspectionShares).set({ revokedAt: new Date() });
    for (let n = 0; n < 10; n++)
      await createInspectionShare(A.ctx, {
        establishmentId: est,
        inspector: "ddpp",
        hours: 4,
        authorName: "Dirigeant",
      });
    for (let n = 0; n < 10; n++) await createHaccpShare(A.ctx, input(), T);
    await expect(createHaccpShare(A.ctx, input(), T)).rejects.toThrow(/10 accès actifs au plus/);
  });
});
