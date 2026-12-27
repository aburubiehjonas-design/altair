/**
 * Contre-audit HACCP (audit 360°, chantier 01) : alertes sanitaires sans perte ni retard, dossier et archives complets,
 * rappels croisés avec les réceptions, retards de nuisibles après un renouvellement de contrat.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { createUser } from "@/lib/services/core/auth";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { deleteEstablishment } from "@/lib/services/account/establishment-deletion";
import { startSupplierRecall, startTiacSuspicion } from "@/lib/services/haccp/haccp-alerts";
import { listHaccpArchives } from "@/lib/services/haccp/haccp-archive";
import { closeCorrectiveAction, listCorrectiveActions } from "@/lib/services/haccp/haccp-corrective";
import { haccpDossier } from "@/lib/services/haccp/haccp-dossier";
import { haccpPeriodSummary } from "@/lib/services/haccp/haccp-period-summary";
import { cancelLabVisit, recordLabVisit, saveLabContract, setLabResult } from "@/lib/services/haccp/lab-sampling";
import { recordVisit, runPestReminders, saveContract } from "@/lib/services/haccp/pest-control";
import { checkRecallsNow } from "@/lib/services/haccp/product-recalls";
import { makeTenant, markArchivesTaken, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string, companyId: string, cook: AccessContext;
const CA = schema.haccpCorrectiveActions;
const ago = (days: number) => new Date(Date.now() - days * 86_400_000);
const day = (d: Date) => d.toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });

const notes = (userId: string, kind: string) =>
  db
    .select()
    .from(schema.notifications)
    .where(and(eq(schema.notifications.userId, userId), eq(schema.notifications.kind, kind)));
const witness = (establishmentId: string, lotNumber: string) =>
  db.insert(schema.kitchenLabels).values({
    organizationId: A.ctx.organizationId,
    establishmentId,
    kind: "temoin",
    productLabel: "Blanquette",
    lotNumber,
    producedAt: ago(1),
    dlc: day(ago(-4)),
    shelfLifeDays: 5,
    format: "62x29",
    printedBy: A.ctx.userId,
  });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("ContreAudit");
  companyId = (await createCompany(A.ctx, { legalName: "Contre SAS" })).id;
  est = (await createEstablishment(A.ctx, { companyId, name: "Le Comptoir" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId, name: "La Terrasse" })).id;
  const userId = await createUser({
    email: "cuisine@contre.test",
    displayName: "Cuisine",
    password: "MotDePasseTest-123",
  });
  await db.insert(schema.memberships).values({ userId, organizationId: A.ctx.organizationId, role: "staff" });
  cook = { userId, organizationId: A.ctx.organizationId, role: "staff", establishmentIds: null };
});
afterAll(async () => {
  await pool.end();
});

describe("alertes sanitaires", () => {
  it("une suspicion d'intoxication prévient les responsables tout de suite, une fois par écart", async () => {
    const meal = day(ago(1));
    const declare = (sickCount: string) =>
      startTiacSuspicion(cook, { establishmentId: est, mealDate: meal, dishes: "Blanquette", sickCount });
    const first = await declare("2");
    const [alerte] = await notes(A.ctx.userId, "tiac");
    // C16-241 : le danger d'abord, « Le Comptoir : Suspicion d'intoxication (TIAC) : repas du… » le repoussait après le nom du lieu.
    expect(alerte!.title).toMatch(/^Suspicion d'intoxication (à|au|aux|chez) .+ : repas du \d{2}\/\d{2}\/\d{4}$/);
    expect(await notes(A.ctx.userId, "tiac")).toHaveLength(1);
    // Même déclaration renvoyée : ni deuxième écart, ni deuxième message.
    expect((await declare("2")).actionId).toBe(first.actionId);
    expect(await notes(A.ctx.userId, "tiac")).toHaveLength(1);
    // Écart clos, puis la même déclaration revient : elle n'est pas rangée dans un écart déjà clos.
    await closeCorrectiveAction(A.ctx, first.actionId, "Plats isolés et ARS prévenue, aucun autre malade.");
    const again = await declare("2");
    expect(again.actionId).not.toBe(first.actionId);
    const [row] = await db.select().from(CA).where(eq(CA.id, again.actionId));
    expect(row!.closedAt).toBeNull();
    expect(await notes(A.ctx.userId, "tiac")).toHaveLength(2);
  });

  it("un rappel fournisseur prévient aussi les responsables du site", async () => {
    await startSupplierRecall(cook, { establishmentIds: [est], product: "Reblochon", lot: "RB-77" });
    const got = await notes(A.ctx.userId, "rappel_fournisseur");
    expect(got).toHaveLength(1);
    expect(got[0]!.title).toMatch(/^Rappel fournisseur (à|au|aux|chez) .+ : Reblochon \(lot RB-77\)$/);
    // Rien de noté ne veut pas dire rien en réserve : « 0 livraison, 0 étiquette » rassurait à tort.
    expect(got[0]!.body).toContain("Aucune trace de ce lot dans ALTAIR ici : vérifiez les réserves");
    expect(got[0]!.body).not.toContain("0 livraison");
    expect(got[0]!.href).toBe(`/haccp/actions-correctives?e=${est}`);
  });
});

describe("dossier et archives", () => {
  it("le dossier compte les plats témoins et les analyses du laboratoire, écarts compris", async () => {
    await witness(est, "L-T-1");
    await saveLabContract(A.ctx, null, { establishmentId: est, providerName: "Labo Test" });
    const visit = async () =>
      (await recordLabVisit(A.ctx, { establishmentId: est, visitOn: day(ago(2)), samples: "Mousse" })).id;
    await visit();
    await setLabResult(A.ctx, await visit(), { result: "non_conforme", resultNote: "Flore totale élevée" });
    await cancelLabVisit(A.ctx, await visit(), "Saisi deux fois");
    const d = await haccpDossier(A.ctx, est, { from: day(ago(10)), to: day(ago(0)) });
    const by = Object.fromEntries(d.counts.map((c) => [c.label, c]));
    expect(by["Plats témoins"]).toMatchObject({ n: 1 });
    expect(by["Décongélations"]).toMatchObject({ n: 0 });
    expect(by["Analyses du laboratoire"]).toMatchObject({ n: 2, nc: 1, cancelled: 1 });
  });

  it("C01-094 : le dossier garde un écart plus ancien resté à traiter, et la nuit du dernier jour (C01-095)", async () => {
    const id = (await createEstablishment(A.ctx, { companyId, name: "Écarts anciens" })).id;
    const gap = (title: string, detectedAt: string, closedAt?: string) =>
      db.insert(CA).values({
        organizationId: A.ctx.organizationId,
        establishmentId: id,
        source: "manuel",
        title,
        detectedAt: new Date(detectedAt),
        dedupKey: title,
        ...(closedAt ? { closedAt: new Date(closedAt), closedBy: A.ctx.userId, actionTaken: "Réparé, contrôlé" } : {}),
      });
    await gap("Ancien ouvert", "2026-09-10T10:00:00Z");
    await gap("Ancien clos avant", "2026-09-10T10:00:00Z", "2026-09-12T10:00:00Z");
    await gap("Ancien clos pendant", "2026-09-10T10:00:00Z", "2026-10-02T10:00:00Z");
    await gap("Nuit du dernier jour", "2026-10-31T23:30:00Z"); // 0 h 30 à Paris : service du 31
    await gap("Après", "2026-11-01T10:00:00Z");
    const period = { from: "2026-10-01", to: "2026-10-31" };
    const l = await listCorrectiveActions(A.ctx, [id], { status: "toutes", period });
    expect(l.map((x) => x.action.title).sort()).toEqual([
      "Ancien clos pendant",
      "Ancien ouvert",
      "Nuit du dernier jour",
    ]);
    expect((await haccpPeriodSummary(A.ctx.organizationId, id, period)).corrective).toEqual({ total: 1, open: 1 });
  });

  it.each(["plats témoins", "nuisibles", "laboratoire"])(
    "supprimer un site suivi seulement par %s garde son dossier",
    async (what) => {
      const name = `Annexe ${what}`;
      const id = (await createEstablishment(A.ctx, { companyId, name })).id;
      if (what === "plats témoins") await witness(id, "L-T-9");
      else if (what === "nuisibles") await recordVisit(A.ctx, { establishmentId: id, visitOn: day(ago(0)) });
      else await recordLabVisit(A.ctx, { establishmentId: id, visitOn: day(ago(0)) });
      if (what === "plats témoins")
        await db
          .update(schema.establishments)
          .set({ createdAt: ago(30) })
          .where(eq(schema.establishments.id, id));
      await markArchivesTaken();
      await deleteEstablishment(A.ctx, { establishmentId: id, confirmName: name });
      expect((await listHaccpArchives(A.ctx)).filter((a) => a.establishmentName === name)).toHaveLength(1);
    },
  );
});

describe("C01-110 : passages saisis à une date antérieure à l'arrivée dans ALTAIR", () => {
  it("la suppression du site les garde dans ses archives", async () => {
    const name = "Annexe ancienne";
    const id = (await createEstablishment(A.ctx, { companyId, name })).id;
    await recordVisit(A.ctx, { establishmentId: id, visitOn: day(ago(300)) });
    await recordLabVisit(A.ctx, { establishmentId: id, visitOn: day(ago(40)) });
    await markArchivesTaken();
    await deleteEstablishment(A.ctx, { establishmentId: id, confirmName: name });
    const kept = (await listHaccpArchives(A.ctx)).filter((a) => a.establishmentName === name);
    for (const d of [day(ago(300)), day(ago(40))])
      expect(kept.some((a) => a.periodFrom <= d && d <= a.periodTo)).toBe(true);
  });
});

describe("refroidissements hors délai", () => {
  it("compte le jugement du registre : 2 h 00 min 29 s est hors délai", async () => {
    const start = ago(3);
    const row = (seconds: number, conform: boolean) => ({
      organizationId: A.ctx.organizationId,
      establishmentId: est2,
      kind: "refroidissement",
      productLabel: "Fond",
      startAt: start,
      startTemp: "70",
      endAt: new Date(start.getTime() + seconds * 1000),
      endTemp: "8",
      status: "termine",
      conform,
      correctiveAction: conform ? null : "Fond jeté après contrôle",
      dangerExitAt: new Date(start.getTime() + seconds * 1000),
      dangerMinutes: Math.round(seconds / 60),
      maxMinutes: 120,
      recordedBy: A.ctx.userId,
    });
    await db.insert(schema.productTemperatures).values([row(7229, false), row(5400, true)]);
    const s = await haccpPeriodSummary(A.ctx.organizationId, est2, { from: day(ago(5)), to: day(ago(0)) });
    expect(s.cooling).toMatchObject({ done: 2, late: 1 });
  });
});

describe("rappels officiels et réceptions", () => {
  it("un lot noté au contrôle de réception suffit, et seul le site demandé est vérifié", async () => {
    await db.insert(schema.productRecalls).values({
      sourceId: 9001,
      publishedAt: ago(1),
      label: "Rillettes de porc",
      brand: "Charcuterie Test",
      gtins: [],
      lots: ["RI2026A"],
      fetchedAt: new Date(),
    });
    for (const establishmentId of [est, est2]) {
      const [c] = await db
        .insert(schema.receptionControls)
        .values({
          organizationId: A.ctx.organizationId,
          establishmentId,
          supplierName: "Charcuterie Test",
          receivedAt: ago(4),
          decision: "accepte",
          conform: true,
          recordedBy: A.ctx.userId,
        })
        .returning();
      await db.insert(schema.receptionControlLines).values({
        organizationId: A.ctx.organizationId,
        controlId: c!.id,
        position: 0,
        label: "Rillettes",
        category: "autre",
        lotNumber: "RI-2026-A",
        conform: true,
      });
    }
    expect((await checkRecallsNow(A.ctx, est)).opened).toBe(1);
    const acts = await db.select().from(CA).where(eq(CA.source, "rappel_produit"));
    expect(acts.map((a) => a.establishmentId)).toEqual([est]);
    expect(acts[0]!.detail).toContain("RI-2026-A");
  });
});

describe("nuisibles", () => {
  it("contrat renouvelé : le passage fait sous l'ancien contrat compte, pas de faux retard", async () => {
    const contract = { establishmentId: est2, providerName: "Anti-nuisibles Test", visitsPerYear: "4" };
    await saveContract(A.ctx, null, { ...contract, startsOn: day(ago(400)) });
    await recordVisit(A.ctx, { establishmentId: est2, visitOn: day(ago(20)) });
    await saveContract(A.ctx, null, { ...contract, startsOn: day(ago(400)) });
    expect((await runPestReminders(new Date())).opened).toBe(0);
  });
  it("une date impossible est refusée en clair, pas en erreur technique", async () => {
    await expect(
      saveContract(A.ctx, null, { establishmentId: est2, providerName: "Test", startsOn: "2026-02-31" }),
    ).rejects.toThrow(/Date incomplète/);
  });
});
