import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { leaveCounters } from "@/lib/services/team/leave";
import { rhWatch } from "@/lib/services/team/rh-overview";
import { createEmployee } from "@/lib/services/team/team";
import { addDays } from "@/lib/team/planning";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Audit 360°, tour 110 (C12-188 à C12-194). Données fictives uniquement.
const TODAY = "2027-05-20";
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;

type Terms = Partial<typeof schema.employeeContracts.$inferInsert> & { startDate: string };
/** Un salarié et ses contrats, écrits tels quels (l'écran refuserait certains enchaînements passés). */
const staff = async (contracts: Terms[], person: Partial<typeof schema.employees.$inferInsert> = {}) => {
  const { id } = await createEmployee(A.ctx, {
    establishmentId: est,
    team: "Salle",
    firstName: `Essai${crypto.randomUUID().slice(0, 4)}`,
    birthName: "Fictif",
  });
  if (Object.keys(person).length) await db.update(schema.employees).set(person).where(eq(schema.employees.id, id));
  await db.insert(schema.employeeContracts).values(
    contracts.map((c) => ({
      organizationId: A.org.id,
      employeeId: id,
      kind: "cdi",
      position: "Serveur",
      weeklyHours: "35",
      hourlyRateGross: "13",
      createdBy: A.ctx.userId,
      ...c,
    })),
  );
  return id;
};
const watch = () => rhWatch(A.ctx, est, TODAY, undefined, { staffOnly: true });
const item = async (key: string) => (await watch()).items.find((i) => i.key === key);
const declared = { dpaeStatus: "enregistree", dpaeDeclaredOn: "2026-01-01" };

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("EmbauchesSuivies");
  const co = await createCompany(A.ctx, { legalName: "Embauches SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Embauches" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("RH › À faire : embauches et contrats qui se suivent", () => {
  it("une embauche prévue après le 1er juin n'empêche plus d'ouvrir les congés (C12-188)", async () => {
    const id = await staff([{ startDate: "2027-06-14" }]);
    const row = (await leaveCounters(A.ctx, { establishmentIds: [est], filter: "tous", today: TODAY })).find(
      (r) => r.employee.id === id,
    );
    expect(row?.cp).toMatchObject({ total: "0.00", periodStart: "2026-06-01" });
    // Extra ce mois-ci, CDI en juin : « À faire » tombait aussi en erreur.
    await staff([{ kind: "extra", startDate: TODAY, endDate: TODAY, ...declared }, { startDate: "2027-06-15" }]);
    expect((await watch()).kpis.inContract).toBe(1);
  });

  it("CDD suivi d'un CDI au même poste : pas de nouvelle DPAE ; autre poste ou stage : à déclarer d'avance (C12-189)", async () => {
    const cdd = { kind: "cdd", startDate: "2027-03-01", endDate: "2027-05-09" };
    const same = await staff([{ ...cdd, ...declared }, { startDate: "2027-05-10" }]);
    expect(await item(`dpae-${same}`)).toBeUndefined();
    // Le premier contrat n'a jamais été déclaré : c'est lui qu'il faut régler.
    const never = await staff([cdd, { startDate: "2027-05-10" }]);
    expect((await item(`dpae-${never}`))?.detail).toContain("en poste depuis le 01/03");
    const other = await staff([
      { ...cdd, ...declared },
      { startDate: "2027-05-10", position: "Chef de rang" },
    ]);
    expect((await item(`dpae-${other}`))?.detail).toContain("en poste depuis le 10/05");
    const trainee = await staff([
      { kind: "stage", startDate: "2027-03-01", endDate: "2027-05-31" },
      { startDate: "2027-06-01" },
    ]);
    expect((await item(`dpae-${trainee}`))?.detail).toContain("avant l'embauche du 01/06");
  });

  it("visite médicale : délai compté depuis le premier contrat, aucun pour un stagiaire (C12-190, C12-194)", async () => {
    const id = await staff([
      { kind: "cdd", startDate: "2027-01-04", endDate: "2027-04-30", ...declared },
      { startDate: "2027-05-01" },
    ]);
    expect((await item("visites-retard"))?.who?.map((w) => w.id)).toContain(id);
    const trainee = await staff([{ kind: "stage", startDate: "2027-01-04", endDate: "2027-06-30" }]);
    expect((await item("visites-retard"))?.who?.map((w) => w.id)).not.toContain(trainee);
  });

  it("entrées et sorties : un renouvellement n'en est pas une, un extra compte une fois (C12-191)", async () => {
    const before = (await watch()).kpis;
    await staff([
      { kind: "cdd", startDate: "2027-03-01", endDate: "2027-05-14", ...declared },
      { startDate: "2027-05-15" },
    ]);
    expect((await watch()).kpis).toMatchObject({ entries: before.entries, exits: before.exits });
    await staff(["2027-05-03", "2027-05-08", "2027-05-12"].map((d) => ({ kind: "extra", startDate: d, endDate: d })));
    expect((await watch()).kpis).toMatchObject({ entries: before.entries + 1, exits: before.exits + 1 });
  });

  it("absentéisme : un arrêt après la fin du contrat ne compte pas (C12-192)", async () => {
    const before = (await watch()).kpis.absenteeism;
    const id = await staff([{ kind: "cdd", startDate: "2027-01-04", endDate: "2027-04-30" }]);
    await db.insert(schema.planningAbsences).values(
      Array.from({ length: 15 }, (_, i) => ({
        organizationId: A.org.id,
        employeeId: id,
        date: addDays("2027-05-01", i),
        kind: "maladie" as const,
        part: "journee",
        createdBy: A.ctx.userId,
      })),
    );
    expect(before).toBe("0,0 %");
    expect((await watch()).kpis.absenteeism).toBe(before);
  });

  it("absentéisme : un salarié parti dans le mois compte encore, un stagiaire jamais (C02-283)", async () => {
    const rate = async () => (await watch()).kpis.absenteeism;
    const before = await rate();
    const trainee = await staff([{ kind: "stage", startDate: "2027-05-01", endDate: "2027-06-30" }]);
    const id = await staff([{ kind: "cdd", startDate: "2027-01-04", endDate: "2027-05-10" }]);
    for (const employeeId of [trainee, id])
      await db.insert(schema.planningAbsences).values(
        Array.from({ length: 10 }, (_, i) => ({
          organizationId: A.org.id,
          employeeId,
          date: addDays("2027-05-01", i),
          kind: "maladie" as const,
          part: "journee",
          createdBy: A.ctx.userId,
        })),
      );
    const present = await rate();
    expect(present).not.toBe(before);
    // Sorti des effectifs, il disparaissait du taux avec ses dix jours d'arrêt.
    await db.update(schema.employees).set({ archivedAt: new Date() }).where(eq(schema.employees.id, id));
    expect(await rate()).toBe(present);
    await db.delete(schema.planningAbsences).where(eq(schema.planningAbsences.employeeId, trainee));
    expect(await rate()).toBe(present);
  });

  it("extra à venir au titre de séjour expiré : signalé avant sa venue (C12-193)", async () => {
    const extra = { kind: "extra", startDate: "2027-05-28", endDate: "2027-05-28", ...declared };
    const id = await staff([extra], { workPermitType: "Carte de résident", workPermitExpiry: "2027-05-10" });
    expect(await item(`sejour-${id}`)).toMatchObject({ severity: "rouge" });
    // Titre valable : rien de plus, comme avant.
    const ok = await staff([extra], { workPermitType: "Carte de résident", workPermitExpiry: "2029-01-01" });
    expect((await watch()).items.filter((i) => i.key.endsWith(ok))).toEqual([]);
  });
});
