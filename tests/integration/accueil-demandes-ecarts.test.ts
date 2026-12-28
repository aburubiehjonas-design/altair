/** Audit 360°, chantier 08, tour 11 : rappels de produits, écarts et demandes de l'équipe dans « À faire ». Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import {
  listAbsenceRequests,
  pendingAbsenceRequests,
  pendingRequestCount,
} from "@/lib/services/team/employee-demandes";
import { absencesOfMonth } from "@/lib/services/team/rh-overview";
import { pendingAdvancesByPlace } from "@/lib/services/team/payroll-deductions";
import { openGaps } from "@/lib/services/haccp/haccp-corrective";
import { homeTodo } from "@/lib/services/steering/home-todo";
import { makeTenant, resetTestDatabase } from "./helpers";

const now = new Date("2026-12-23T10:00:00Z");
type Tenant = Awaited<ReturnType<typeof makeTenant>>;
let A: Tenant, B: Tenant;
let est: string, estB: string;

const gap = (t: Tenant, establishmentId: string, source: string, title: string, extra = {}) =>
  db
    .insert(schema.haccpCorrectiveActions)
    .values({ organizationId: t.ctx.organizationId, establishmentId, source, title, detectedAt: now, ...extra });

async function team(t: Tenant, establishmentId: string) {
  const e = await createEmployee(t.ctx, {
    establishmentId,
    team: "Salle",
    firstName: "Lina",
    birthName: "Exemple",
    contract: { kind: "cdi", startDate: "2026-01-05", position: "Serveur", weeklyHours: "35", hourlyRateGross: "13" },
  });
  await db.insert(schema.absenceRequests).values({
    organizationId: t.ctx.organizationId,
    employeeId: e.id,
    kind: "maladie",
    startDate: "2027-01-04",
    endDate: "2027-01-06",
    createdBy: t.ctx.userId,
  });
  await db.insert(schema.payrollDeductions).values({
    organizationId: t.ctx.organizationId,
    establishmentId,
    employeeId: e.id,
    kind: "acompte",
    monthFrom: "2026-12",
    monthTo: "2026-12",
    amount: "150.00",
  });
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
  await gap(A, est, "rappel_produit", "Rappel produit (concerné) : Comté · Fromagerie Fictive");
  await gap(A, est, "releves_manquants", "Relevés manquants le 22/12");
  await gap(A, est, "nettoyage_manquant", "Déjà traité", {
    closedAt: now,
    closedBy: A.ctx.userId,
    actionTaken: "Nettoyage refait",
  });
  await gap(B, estB, "rappel_produit", "Rappel produit (concerné) : Produit du voisin");
  await team(A, est);
  await team(B, estB);
});
afterAll(async () => {
  await pool.end();
});

describe("« À faire » reprend ce que les modules attendent", () => {
  it("un produit rappelé passe en premier, avec les écarts ouverts et les demandes, sans rien du voisin", async () => {
    const { tasks, failed } = await homeTodo(A.ctx, ["haccp", "rh"], now);
    expect(failed).toEqual([]);
    expect(tasks[0]).toMatchObject({
      title: "Produit rappelé : ne pas servir",
      detail: "Comté · Fromagerie Fictive",
      level: "urgent",
      href: `/haccp/rappels?e=${est}`,
    });
    const by = (key: string) => tasks.find((t) => t.key.startsWith(key));
    expect(by("haccp-ecarts")).toMatchObject({ title: "Écart d'hygiène à traiter", level: "semaine" });
    expect(by("rh-demandes-absence")).toMatchObject({
      title: "Demande d'absence : Lina Exemple",
      detail: "du 04/01/2027 au 06/01/2027",
      href: "/equipe/demandes",
    });
    expect(by("rh-acomptes")).toMatchObject({ title: "Demande d'acompte", href: expect.stringContaining(est) });
    // Une salariée, personne de formé : l'obligation est dite ici comme dans HACCP › Personnel (C08-162).
    expect(by("haccp-formation")).toMatchObject({ level: "semaine", href: `/haccp/personnel?e=${est}` });
    // Ni le motif de l'absence, ni le montant demandé, ni les données du voisin.
    // Textes affichés seulement : un identifiant tiré au hasard peut contenir « 150 ».
    expect(tasks.map((t) => `${t.title} ${t.detail}`).join("\n")).not.toMatch(/maladie|150|voisin/i);
  });

  it("disparaît une fois la demande décidée", async () => {
    await db
      .update(schema.payrollDeductions)
      .set({ status: "refuse" })
      .where(eq(schema.payrollDeductions.establishmentId, est));
    const { tasks } = await homeTodo(A.ctx, ["haccp", "rh"], now);
    expect(tasks.some((t) => t.key.startsWith("rh-acomptes"))).toBe(false);
    // La comptabilité ne lit de l'équipe que les acomptes : on ne lui dit pas que « RH est à jour ».
    const accountant = await homeTodo({ ...A.ctx, role: "accountant" }, ["rh"], now);
    expect(accountant.covered).not.toContain("rh");
  });

  it("un accident avec arrêt se déclare sous 48 h : juste après le produit rappelé, sans le nom (C08-161)", async () => {
    const [p] = await db.select().from(schema.employees).where(eq(schema.employees.establishmentId, est));
    const at = new Date();
    const today = at.toISOString().slice(0, 10);
    await db.insert(schema.planningAbsences).values({
      organizationId: A.ctx.organizationId,
      employeeId: p!.id,
      date: today,
      kind: "accident_travail",
      createdBy: A.ctx.userId,
    });
    const { tasks, failed } = await homeTodo(A.ctx, ["haccp", "rh"], at);
    expect(failed).toEqual([]);
    expect(tasks.slice(0, 2).map((t) => t.title)).toEqual([
      "Produit rappelé : ne pas servir",
      "Accident avec arrêt : à déclarer sous 48 h",
    ]);
    expect(`${tasks[1]!.title} ${tasks[1]!.detail}`).not.toMatch(/Lina|Exemple/);
  });

  it("salarié parti : une demande pour des jours d'après le départ n'attend plus rien (C08-196)", async () => {
    const E = schema.employees,
      C = schema.employeeContracts;
    const [p] = await db.select().from(E).where(eq(E.establishmentId, est));
    const leave = async (endDate: string) => {
      await db.update(C).set({ endDate }).where(eq(C.employeeId, p!.id));
      await db.update(E).set({ archivedAt: now }).where(eq(E.id, p!.id));
      return [
        (await pendingAbsenceRequests(A.ctx, [est])).length,
        await pendingRequestCount(A.ctx),
        // La page des demandes et RH › Absences disent la même chose que l'accueil (C02-286).
        (await listAbsenceRequests(A.ctx, [est])).pending.length,
        (await absencesOfMonth(A.ctx, est, endDate.slice(0, 7))).pending.length,
      ];
    };
    expect(await leave("2026-12-22")).toEqual([0, 0, 0, 0]);
    // Dernier jour pendant la période demandée : la réponse compte encore pour la dernière paie.
    expect(await leave("2027-01-05")).toEqual([1, 1, 1, 1]);
    await db.update(C).set({ endDate: null }).where(eq(C.employeeId, p!.id));
    await db.update(E).set({ archivedAt: null }).where(eq(E.id, p!.id));
    expect(await pendingAbsenceRequests(A.ctx, [est])).toHaveLength(1);
  });

  it("isole les organisations et exige les droits de chaque module", async () => {
    expect(await openGaps(A.ctx, [estB])).toEqual([]);
    expect(await pendingAbsenceRequests(A.ctx, [estB])).toEqual([]);
    expect(await pendingAdvancesByPlace(A.ctx, [estB])).toEqual([]);
    const staff: AccessContext = { ...A.ctx, role: "staff" };
    await expect(pendingAbsenceRequests(staff, [est])).rejects.toBeInstanceOf(PermissionDeniedError);
    await expect(pendingAdvancesByPlace(staff, [est])).rejects.toBeInstanceOf(PermissionDeniedError);
  });
});
