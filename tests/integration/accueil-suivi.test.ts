/** Audit 360°, chantier 08, tour 61 : ce qui est commencé ou attendu a sa tâche sur l'accueil. Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { traceStats } from "@/lib/services/haccp/haccp-trace";
import { pestOverview } from "@/lib/services/haccp/pest-control";
import { labOverview } from "@/lib/services/haccp/lab-sampling";
import { runningPastDue } from "@/lib/services/haccp/haccp-attente";
import { payslipsToCheck } from "@/lib/services/team/team-waiting";
import { homeTodo } from "@/lib/services/steering/home-todo";
import { makeTenant, resetTestDatabase } from "./helpers";

const now = new Date("2026-12-23T14:00:00Z");
const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
type Tenant = Awaited<ReturnType<typeof makeTenant>>;
let A: Tenant, B: Tenant;
let est: string, estB: string;

async function started(t: Tenant, establishmentId: string) {
  const own = { organizationId: t.ctx.organizationId, establishmentId, recordedBy: t.ctx.userId };
  const product = (productLabel: string, minutes: number, extra: object = {}) => ({
    ...own,
    kind: "refroidissement",
    productLabel,
    startAt: ago(minutes),
    startTemp: "75",
    status: "en_cours",
    targetTemp: "10",
    maxMinutes: 120,
    ...extra,
  });
  const rows = await db
    .insert(schema.productTemperatures)
    .values([
      product("Blanquette", 180),
      product("Crème anglaise", 200),
      product("Riz", 60),
      product("Fond annulé", 300, { cancelledAt: ago(10), cancelledBy: t.ctx.userId, cancelReason: "essai fictif" }),
      product("Gratin", 150, { kind: "remise_en_temperature", startTemp: "4" }),
      product("Daube", 2000),
      product("Soupe", 30, { kind: "remise_en_temperature", startTemp: "4" }),
    ])
    .returning({ id: schema.productTemperatures.id });
  // La crème est passée sous 10 °C à temps : il ne manque que la mesure de fin.
  await db
    .insert(schema.productTemperaturePoints)
    .values({ ...own, productTemperatureId: rows[1]!.id, temperature: "8", measuredAt: ago(110) });
  return rows.map((r) => r.id);
}

async function providers(t: Tenant, establishmentId: string) {
  const own = { organizationId: t.ctx.organizationId, establishmentId };
  await db.insert(schema.pestControlContracts).values({
    ...own,
    providerName: "Nuisibles Fictifs",
    startsOn: "2026-01-05",
    endsOn: "2027-01-10",
    visitsPerYear: 4,
    createdBy: t.ctx.userId,
  });
  await db
    .insert(schema.pestControlVisits)
    .values({ ...own, visitOn: "2026-09-15", kind: "contrat", recordedBy: t.ctx.userId });
  await db.insert(schema.labContracts).values({
    ...own,
    providerName: "Labo Fictif",
    startsOn: "2026-01-05",
    endsOn: "2026-12-01",
    visitsPerYear: 2,
    createdBy: t.ctx.userId,
  });
  const [visit] = await db
    .insert(schema.labVisits)
    .values([
      { ...own, visitOn: "2026-11-20", recordedBy: t.ctx.userId },
      { ...own, visitOn: "2026-12-18", recordedBy: t.ctx.userId },
    ])
    .returning({ id: schema.labVisits.id });
  return visit!.id;
}

beforeAll(async () => {
  await resetTestDatabase();
  const make = async (name: string) => {
    const t = await makeTenant(name);
    const co = await createCompany(t.ctx, { legalName: `${name} SAS` });
    return { t, id: (await createEstablishment(t.ctx, { companyId: co.id, name })).id };
  };
  ({ t: A, id: est } = await make("Accueil Fictif"));
  ({ t: B, id: estB } = await make("Voisin"));
});
afterAll(async () => {
  await pool.end();
});

const seen = async (ctx: AccessContext, packs: Parameters<typeof homeTodo>[1], keys: string[]) => {
  const r = await homeTodo(ctx, packs, now);
  expect(r.failed).toEqual([]);
  return r.tasks.filter((t) => keys.some((k) => t.key.startsWith(k)));
};

describe("« À faire » : commencé ou attendu", () => {
  it("refroidissement hors délai en tête, mêmes comptes que la page HACCP (C08-211)", async () => {
    const ids = await started(A, est);
    await started(B, estB);
    const KEYS = ["haccp-refroidissement", "haccp-produit"];
    const tasks = await seen(A.ctx, ["haccp"], KEYS);
    expect(tasks.map((t) => [t.title, t.level, t.href])).toEqual([
      ["Refroidissement hors délai", "urgent", `/haccp/refroidissement?e=${est}#suivi-${ids[0]}`],
      ["Contrôle de produit à terminer", "semaine", `/haccp/temperatures-produit?e=${est}`],
      ["Refroidissement à terminer", "semaine", `/haccp/refroidissement?e=${est}#suivi-${ids[1]}`],
      // Plus d'un jour : le produit est parti, ce n'est plus une urgence.
      ["Refroidissement oublié", "semaine", `/haccp/refroidissement?e=${est}#suivi-${ids[5]}`],
    ]);
    expect((await homeTodo(A.ctx, ["haccp"], now)).tasks[0]!.title).toBe("Refroidissement hors délai");
    expect((await traceStats(A.ctx, est, now)).cooling).toEqual({ inProgress: 4, late: 2, endDue: 1 });
    // La lecture seule ne peut pas mesurer ; le restaurant d'un autre compte ne se lit pas.
    expect(await seen({ ...A.ctx, role: "viewer" }, ["haccp"], KEYS)).toEqual([]);
    expect(await runningPastDue(A.ctx, [estB], now)).toEqual([]);
    // Mesure de fin faite : la tâche disparaît.
    await db
      .update(schema.productTemperatures)
      .set({ status: "termine", endAt: now, endTemp: "12", conform: false, correctiveAction: "Produit fictif jeté" })
      .where(eq(schema.productTemperatures.id, ids[0]!));
    expect((await seen(A.ctx, ["haccp"], KEYS)).map((t) => t.title)).not.toContain("Refroidissement hors délai");
  });

  it("prestataires : passage, contrat et résultat d'analyse, comme leurs pages (C08-212)", async () => {
    const visit = await providers(A, est);
    await providers(B, estB);
    const KEYS = ["haccp-nuisibles", "haccp-laboratoire"];
    expect((await seen(A.ctx, ["haccp"], KEYS)).map((t) => [t.title, t.detail, t.href])).toEqual([
      [
        "Résultat d'analyse à noter",
        "prélèvement du 20/11/2026 · Labo Fictif",
        `/haccp/laboratoire?e=${est}&resultat=${visit}#passage-${visit}`,
      ],
      ["Contrat du laboratoire échu", "depuis le 01/12/2026 · Labo Fictif", `/haccp/laboratoire?e=${est}#contrat`],
      [
        "Passage nuisibles à demander",
        "prévu vers le 15/12/2026 · Nuisibles Fictifs",
        `/haccp/nuisibles?e=${est}#noter`,
      ],
      [
        "Contrat nuisibles à renouveler",
        "avant le 10/01/2027 · Nuisibles Fictifs",
        `/haccp/nuisibles?e=${est}#contrat`,
      ],
    ]);
    const pest = await pestOverview(A.ctx, est, now),
      lab = await labOverview(A.ctx, est, now);
    expect([pest.nextDue, pest.late, pest.contractEndsSoon]).toEqual(["2026-12-15", true, true]);
    expect([lab.late, lab.contractExpired, lab.pending]).toEqual([false, true, 2]);
    expect(await seen({ ...A.ctx, role: "viewer" }, ["haccp"], KEYS)).toEqual([]);
  });

  it("bulletins déposés et pas distribués : seulement pour qui voit la paie (C08-213)", async () => {
    const batch = (t: Tenant, establishmentId: string, status: string) => ({
      organizationId: t.ctx.organizationId,
      establishmentId,
      period: "2026-11",
      fileName: "bulletins-fictifs.pdf",
      size: 10,
      sha256: "0".repeat(64),
      pageCount: 1,
      status,
      createdBy: t.ctx.userId,
    });
    const [b] = await db
      .insert(schema.payslipBatches)
      .values([batch(A, est, "a_verifier"), batch(A, est, "distribue"), batch(B, estB, "a_verifier")])
      .returning({ id: schema.payslipBatches.id });
    expect((await seen(A.ctx, ["rh"], ["rh-bulletins"])).map((t) => [t.title, t.href])).toEqual([
      ["Bulletins de novembre 2026 à distribuer", `/rh/bulletins/${b!.id}`],
    ]);
    expect(await seen({ ...A.ctx, role: "chef" }, ["rh"], ["rh-bulletins"])).toEqual([]);
    expect(await payslipsToCheck(A.ctx, [estB])).toEqual([]);
  });
});
