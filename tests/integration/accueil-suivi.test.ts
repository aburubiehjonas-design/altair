/** Audit 360°, chantier 08, tour 61 : ce qui est commencé ou attendu a sa tâche sur l'accueil. Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import type { AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { traceStats } from "@/lib/services/haccp/haccp-trace-lecture";
import { pestOverview } from "@/lib/services/haccp/pest-control";
import { labOverview } from "@/lib/services/haccp/lab-sampling";
import { runningPastDue } from "@/lib/services/haccp/haccp-attente";
import { exitPapers, payslipsToCheck } from "@/lib/services/team/team-waiting";
import { createEmployee } from "@/lib/services/team/team";
import { addDays } from "@/lib/team/planning";
import { salesToImport } from "@/lib/services/finance/forecast";
import { monthsToSend } from "@/lib/services/finance/month-close";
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
      ["Refroidissement à terminer", "jour", `/haccp/refroidissement?e=${est}#suivi-${ids[1]}`],
      ["Contrôle de produit à terminer", "semaine", `/haccp/temperatures-produit?e=${est}`],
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

  it("C08-222 : mois à envoyer à la comptable, rappelé après le 10 à qui envoie ses mois par ALTAIR", async () => {
    const at = async (day: string) => (await monthsToSend(A.ctx, [est], day)).map((m) => [m.month, m.late]);
    expect(await at("2026-12-10")).toEqual([["2026-11", false]]);
    expect(await at("2026-12-11")).toEqual([]);
    const sent = (month: string) =>
      db.insert(schema.payrollMonthClosings).values({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        month,
        version: 1,
        snapshot: [],
        sentBy: A.ctx.userId,
      });
    await sent("2026-10");
    expect(await at("2026-12-11")).toEqual([["2026-11", true]]);
    const [t] = await seen(A.ctx, ["rh"], ["rh-mois"]);
    expect([t!.title, t!.detail]).toEqual(["Envoyer novembre 2026 à la comptable : en retard", "attendu avant le 10"]);
    await sent("2026-11");
    expect(await at("2026-12-11")).toEqual([]);
    await expect(monthsToSend({ ...A.ctx, role: "chef" }, [est], "2026-12-11")).rejects.toThrow();
  });

  it("C08-223 : papiers de sortie d'un salarié parti, jusqu'à leur dépôt ou leur envoi", async () => {
    const leaver = async (firstName: string, kind: "saisonnier" | "stage" | "extra", endDate: string) => {
      const { id } = await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName,
        birthName: "Fictif",
        contract: {
          kind,
          startDate: "2026-10-01",
          endDate,
          position: "Serveur",
          weeklyHours: "35",
          hourlyRateGross: "13",
        },
      });
      await db.update(schema.employees).set({ archivedAt: now }).where(eq(schema.employees.id, id));
      return id;
    };
    const noa = await leaver("Noa", "saisonnier", "2026-12-20");
    await leaver("Ada", "stage", "2026-12-20");
    await leaver("Max", "extra", "2026-12-20");
    await leaver("Zoé", "saisonnier", "2026-11-30");
    const tasks = async () => (await seen(A.ctx, ["rh"], ["rh-sortie"])).map((t) => [t.title, t.detail, t.href]);
    expect(await tasks()).toEqual([
      [
        "Départ : papiers de sortie à remettre",
        "Noa Fictif, contrat terminé le 20/12/2026",
        `/equipe/${noa}?onglet=documents&fenetre=generer`,
      ],
    ]);
    // Fiche archivée des semaines avant la fin prévue du contrat : pas de rappel après coup.
    const early = await leaver("Tom", "saisonnier", "2026-12-21");
    await db
      .update(schema.employees)
      .set({ archivedAt: new Date("2026-11-20T10:00:00Z") })
      .where(eq(schema.employees.id, early));
    expect(await tasks()).toHaveLength(1);
    // Le dernier jour travaillé n'est pas encore un départ ; un autre compte ne voit rien.
    expect(await exitPapers(A.ctx, [est], "2026-12-20")).toEqual([]);
    expect(await exitPapers(B.ctx, [est], "2026-12-23")).toEqual([]);
    const [file] = await db
      .insert(schema.employeeFiles)
      .values({
        organizationId: A.ctx.organizationId,
        employeeId: noa,
        category: "fin_contrat",
        title: "Certificat fictif",
        fileName: "certificat.pdf",
        mime: "application/pdf",
        size: 10,
        sha256: "1".repeat(64),
        data: Buffer.from("fictif"),
        uploadedBy: A.ctx.userId,
      })
      .returning({ id: schema.employeeFiles.id });
    expect(file).toBeTruthy();
    expect(await tasks()).toEqual([]);
  });

  it("C08-224 : ventes qui n'arrivent plus, à importer ou à vérifier dans la caisse reliée", async () => {
    const [batch] = await db
      .insert(schema.salesImportBatches)
      .values({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        source: "csv",
        fileName: "caisse.csv",
        fileSha256: "ventes",
        rowCount: 1,
        totalHt: "0",
        totalTtc: "0",
        periodFrom: "2026-11-01",
        periodTo: "2026-12-19",
        status: "completed",
        importedBy: A.ctx.userId,
      })
      .returning({ id: schema.salesImportBatches.id });
    // Tous les jours, sauf le lundi, jusqu'au samedi 19 : il manque le dimanche 20 et le mardi 22, pas le lundi 21.
    const days = Array.from({ length: 49 }, (_, i) => addDays("2026-11-01", i)).filter(
      (d) => new Date(`${d}T12:00:00Z`).getUTCDay() !== 1,
    );
    await db.insert(schema.salesEntries).values(
      days.map((d) => ({
        organizationId: A.ctx.organizationId,
        establishmentId: est,
        batchId: batch!.id,
        businessDate: d,
        ticketRef: `R${d}`,
        formatVersion: 2,
        soldTime: "12:30:00",
        product: "Plat du jour",
        category: "Cuisine",
        quantity: "1",
        amountHt: "100.00",
        vatRate: "0.1000",
        vatAmount: "10.00",
        amountTtc: "110.00",
        covers: 5,
        rowHash: d,
      })),
    );
    const tasks = async () =>
      (await seen(A.ctx, ["finance"], ["finance-ventes"])).map((t) => [t.title, t.detail, t.href, t.action]);
    const detail = "dernière vente reçue le 19/12/2026 · 2 jours d'ouverture sans vente";
    expect(await tasks()).toEqual([["Ventes à importer", detail, `/ventes?e=${est}`, "Importer"]]);
    // Un seul jour manquant : l'import de la veille arrive souvent le matin. Plus d'un mois sans rien : on n'insiste pas.
    expect(await salesToImport(A.ctx, [est], "2026-12-22")).toEqual([]);
    expect(await salesToImport(A.ctx, [est], "2027-01-25")).toEqual([]);
    const own = { organizationId: A.ctx.organizationId, establishmentId: est };
    const C = schema.integrationConnections;
    await db.insert(C).values({ ...own, provider: "cashpad", secretEnc: "fictif", status: "connected" });
    expect(await tasks()).toEqual([
      ["La caisse n'envoie plus de ventes", detail, `/ventes/caisse?e=${est}`, "Vérifier"],
    ]);
    // Caisse en panne : l'accueil a déjà la ligne « Cashpad ne répond plus ».
    await db.update(C).set({ status: "error" }).where(eq(C.establishmentId, est));
    expect(await tasks()).toEqual([]);
    await expect(salesToImport({ ...A.ctx, role: "chef" }, [est], "2026-12-23")).rejects.toThrow();
  });
});
