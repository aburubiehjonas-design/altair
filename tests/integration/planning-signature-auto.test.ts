/** v0.322 : envoi automatique du planning à signer (chaque semaine ou chaque mois) et colonnes fixes de l'export du mois. Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { transferEmployee } from "@/lib/services/team/employee-transfer";
import { createShift } from "@/lib/services/team/planning";
import { setAbsence } from "@/lib/services/team/planning-absences";
import { monthPlanningData } from "@/lib/services/team/planning-export-mois";
import { acceptInvite } from "@/lib/services/team/employee-invitations";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import {
  duePeriodStart,
  runPlanningSignatureAuto,
  setSignatureAuto,
  signatureAutoSetting,
} from "@/lib/services/team/planning-signatures-auto";
import { monthSignatures, weekSignatures } from "@/lib/services/team/planning-signatures";
import { weekContentHash } from "@/lib/services/team/planning-signatures-commun";
import { parisDate } from "@/lib/team/clock";
import { addDays, mondayOf } from "@/lib/team/planning";
import { ALWAYS_COUNTED, gridSummary, gridStyle } from "@/lib/team/planning-month-grille";
import { accesArrete, makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, lina: string;
// Paris : lundi 14/12/2026 à 10 h (09:00 UTC) ; la semaine passée commence le 07/12.
const MONDAY_10H = new Date("2026-12-14T09:00:00Z");

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Signe");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Signe SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Signe Paris" })).id;
  const contract = {
    kind: "cdi",
    startDate: "2026-11-02",
    position: "Serveur",
    weeklyHours: "35",
    hourlyRateGross: "13",
  } as const;
  lina = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Lina",
      birthName: "Exemple",
      email: "lina@exemple.test",
      contract,
    })
  ).id;
  const g = await grantEmployeeAccess(A.ctx, lina);
  await acceptInvite(g.token!, "MotDePasse-Essai-1", { ip: "203.0.113.9", userAgent: "vitest" });
  await createShift(A.ctx, {
    establishmentId: est,
    employeeId: lina,
    date: "2026-12-08",
    startTime: "11:00",
    endTime: "15:00",
  });
});
afterAll(async () => {
  await pool.end();
});

describe("envoi automatique du planning à signer", () => {
  it("période due : semaine terminée ou mois précédent", () => {
    expect(duePeriodStart("semaine", "2026-12-14")).toBe("2026-12-07");
    expect(duePeriodStart("semaine", "2026-12-17")).toBe("2026-12-07");
    expect(duePeriodStart("mois", "2027-01-01")).toBe("2026-12-01");
  });

  it("réglage audité, sans envoi d'office de la période déjà terminée", async () => {
    expect(await signatureAutoSetting(A.ctx, est)).toBeNull();
    expect(await setSignatureAuto(A.ctx, est, "semaine", "2026-12-09")).toBe("semaine");
    expect(await signatureAutoSetting(A.ctx, est)).toBe("semaine");
    await expect(setSignatureAuto(A.ctx, est, "annee", "2026-12-09")).rejects.toThrow(/Période/);
    await expect(setSignatureAuto(B.ctx, est, "mois", "2026-12-09")).rejects.toThrow();
    await expect(
      setSignatureAuto({ ...A.ctx, role: "staff", permissions: new Set(["team.view"]) }, est, "mois", "2026-12-09"),
    ).rejects.toThrow();
    // Le 09/12, la semaine du 30/11 est déjà terminée : elle n'est pas envoyée automatiquement.
    expect((await runPlanningSignatureAuto(new Date("2026-12-09T10:00:00Z"))).sent).toBe(0);
    const log = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "planning.signature_auto")));
    expect(log).toHaveLength(1);
  });

  it("le lundi à 9 h, envoie la semaine passée une seule fois", async () => {
    expect((await runPlanningSignatureAuto(new Date("2026-12-14T06:00:00Z"))).sent).toBe(0); // 7 h à Paris : trop tôt
    // C07-094 : « Enregistrer » sans rien changer avant 9 h ne fait pas sauter l'envoi du jour.
    await setSignatureAuto(A.ctx, est, "semaine", "2026-12-14");
    // Accès arrêté : l'envoi attend la reprise au lieu d'être noté comme fait (C16-161).
    await accesArrete(A.org.id, true);
    expect(await runPlanningSignatureAuto(MONDAY_10H)).toEqual({ sent: 0, establishments: 0 });
    await accesArrete(A.org.id, false);
    expect(await runPlanningSignatureAuto(MONDAY_10H)).toEqual({ sent: 1, establishments: 1 });
    expect((await weekSignatures(A.ctx, est, "2026-12-07")).get(lina)!.status).toBe("envoye");
    expect(await runPlanningSignatureAuto(new Date("2026-12-14T15:00:00Z"))).toEqual({ sent: 0, establishments: 0 });
    const reqs = await db
      .select()
      .from(schema.planningSignatureRequests)
      .where(eq(schema.planningSignatureRequests.employeeId, lina));
    expect(reqs.map((r) => [r.period, r.periodStart, r.sends])).toEqual([["semaine", "2026-12-07", 1]]);
  });

  it("C02-066 : une erreur dans un restaurant n'arrête pas les suivants, et la tâche est dite en échec", async () => {
    const [here] = await db.select().from(schema.establishments).where(eq(schema.establishments.id, est));
    const add = async (name: string) => (await createEstablishment(A.ctx, { companyId: here!.companyId, name })).id;
    const others = [await add("Signe Lyon"), await add("Signe Lille")];
    for (const id of others) await setSignatureAuto(A.ctx, id, "semaine", "2026-12-16");
    // Panne simulée sur l'un des trois : son passage ne peut plus être enregistré.
    await db.execute(
      sql.raw(`CREATE FUNCTION panne_test() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.id = '${others[0]}' THEN RAISE EXCEPTION 'panne simulée'; END IF; RETURN NEW; END $$`),
    );
    await db.execute(
      sql`CREATE TRIGGER panne_test BEFORE UPDATE ON establishments FOR EACH ROW EXECUTE FUNCTION panne_test()`,
    );
    try {
      await expect(runPlanningSignatureAuto(new Date("2026-12-21T10:00:00Z"))).rejects.toThrow(/1 sur 3 en échec/);
    } finally {
      await db.execute(sql`DROP TRIGGER panne_test ON establishments`);
      await db.execute(sql`DROP FUNCTION panne_test()`);
    }
    const rows = await db
      .select()
      .from(schema.establishments)
      .where(eq(schema.establishments.organizationId, A.org.id));
    const last = new Map(rows.map((r) => [r.id, r.planningSignatureAutoLast]));
    expect([last.get(est), last.get(others[0]!), last.get(others[1]!)]).toEqual([
      "2026-12-14",
      "2026-12-07",
      "2026-12-14",
    ]);
    for (const id of others) await setSignatureAuto(A.ctx, id, "aucun", "2026-12-21");
  });

  it("passage en 2027 : décembre part le 1er janvier, la semaine à cheval le lundi 4, une seule fois chacun", async () => {
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: lina,
      date: "2026-12-30",
      startTime: "11:00",
      endTime: "15:00",
    });
    const demandes = async (start: string) =>
      (
        await db
          .select()
          .from(schema.planningSignatureRequests)
          .where(eq(schema.planningSignatureRequests.employeeId, lina))
      ).filter((r) => r.periodStart === start).length;
    await setSignatureAuto(A.ctx, est, "semaine", "2026-12-29");
    // Dimanche 03/01 : la semaine du 28/12 n'est pas finie.
    expect((await runPlanningSignatureAuto(new Date("2027-01-03T10:00:00Z"))).sent).toBe(0);
    expect((await runPlanningSignatureAuto(new Date("2027-01-04T09:00:00Z"))).sent).toBe(1);
    expect((await runPlanningSignatureAuto(new Date("2027-01-05T09:00:00Z"))).sent).toBe(0);
    expect(await demandes("2026-12-28")).toBe(1);
    await setSignatureAuto(A.ctx, est, "mois", "2026-12-31");
    expect((await runPlanningSignatureAuto(new Date("2026-12-31T10:00:00Z"))).sent).toBe(0);
    expect((await runPlanningSignatureAuto(new Date("2027-01-01T09:00:00Z"))).sent).toBe(1);
    expect((await runPlanningSignatureAuto(new Date("2027-01-02T09:00:00Z"))).sent).toBe(0);
    expect(await demandes("2026-12-01")).toBe(1);
  });

  it("arrêté : plus rien ne part", async () => {
    expect(await setSignatureAuto(A.ctx, est, "aucun", "2026-12-15")).toBeNull();
    expect(await runPlanningSignatureAuto(new Date("2026-12-21T10:00:00Z"))).toEqual({ sent: 0, establishments: 0 });
  });
});

describe("export du mois : colonnes d'absences fixes à droite", () => {
  it("AT, ATJ, MP, MAT, PAT, SS, AI toujours présentes, puis les autres codes du mois", async () => {
    await setAbsence(A.ctx, { employeeId: lina, date: "2026-12-10", until: "2026-12-11", kind: "accident_travail" });
    await setAbsence(A.ctx, { employeeId: lina, date: "2026-12-12", kind: "formation" });
    const data = await monthPlanningData(A.ctx, est, "2026-12");
    const s = gridSummary(data);
    const codes = s.countCols.map((c) => c.code);
    expect(codes.slice(0, ALWAYS_COUNTED.length)).toEqual(ALWAYS_COUNTED.map((k) => gridStyle(k).code));
    expect(codes).toEqual(expect.arrayContaining(["R", "CP", "AM", "AT", "ATJ", "MP", "MAT", "PAT", "SS", "AI", "FO"]));
    expect(s.sum("AT")).toBe(2);
    expect(s.sum("MAT")).toBe(0);
    // Règles de paie : seulement les codes présents dans le mois (pas de ligne vide pour MAT).
    expect(s.rules.some((r) => r.code === "AT")).toBe(true);
    expect(s.rules.some((r) => r.code === "MAT")).toBe(false);
  });

  it("C02-110 : après un transfert, l'absence d'avant reste à signer dans l'ancien restaurant", async () => {
    // La mutation prend effet le jour même : dates relatives à aujourd'hui.
    const today = parisDate(new Date()),
      past = addDays(today, -21);
    const co = await db.select().from(schema.companies).where(eq(schema.companies.organizationId, A.org.id));
    const other = (await createEstablishment(A.ctx, { companyId: co[0]!.id, name: "Signe Lyon" })).id;
    const [group] = await db.insert(schema.establishmentGroups).values({ name: "Signe" }).returning();
    await db
      .insert(schema.establishmentGroupEstablishments)
      .values([est, other].map((establishmentId) => ({ groupId: group!.id, establishmentId })));
    await setAbsence(A.ctx, { employeeId: lina, date: past, kind: "maladie" });
    expect((await weekSignatures(A.ctx, est, mondayOf(past))).has(lina)).toBe(true);
    await transferEmployee(A.ctx, lina, { targetEstablishmentId: other, date: today });
    expect((await weekSignatures(A.ctx, est, mondayOf(past))).has(lina)).toBe(true);
    expect((await weekSignatures(A.ctx, other, mondayOf(past))).has(lina)).toBe(false);
  });

  it("C02-282 : un congé resté posé après le départ n'est pas à signer, et le mois signé reste signé", async () => {
    const { id } = await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Partie",
      birthName: "Exemple",
      contract: { kind: "cdi", startDate: "2026-09-01", position: "Serveur", weeklyHours: "35", hourlyRateGross: "13" },
    });
    for (const date of ["2026-10-06", "2026-10-20"])
      await setAbsence(A.ctx, { employeeId: id, date, kind: "conge_paye" });
    const state = async () => (await monthSignatures(A.ctx, [id], "2026-10")).get(id);
    await db.insert(schema.planningSignatures).values({
      organizationId: A.org.id,
      establishmentId: est,
      employeeId: id,
      userId: A.ctx.userId,
      period: "semaine",
      weekStart: "2026-10-05",
      periodEnd: "2026-10-11",
      contentHash: weekContentHash([], [{ date: "2026-10-06", kind: "conge_paye", part: "journee" }]),
      signaturePng: Buffer.from([1]),
    });
    expect(await state()).toMatchObject({ status: "partiel", weeksSigned: 1, weeksTotal: 2 });
    // Départ le 10 octobre : le congé du 20 est resté au planning.
    const C = schema.employeeContracts;
    await db.update(C).set({ endDate: "2026-10-10", endReason: "demission" }).where(eq(C.employeeId, id));
    await db.update(schema.employees).set({ archivedAt: new Date() }).where(eq(schema.employees.id, id));
    expect(await state()).toMatchObject({ status: "signe", weeksSigned: 1, weeksTotal: 1 });
    expect((await weekSignatures(A.ctx, est, "2026-10-05")).has(id)).toBe(true);
    expect((await weekSignatures(A.ctx, est, "2026-10-19")).has(id)).toBe(false);
  });
});
