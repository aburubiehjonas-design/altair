import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { eq, getTableName } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { deleteEmployee, employeeDeletionBlockers } from "@/lib/services/team/team-depart";
import { makeTenant, resetTestDatabase } from "./helpers";

/**
 * Audit d'architecture ARC-18 (v0.624) : supprimer une fiche salarié emportait en cascade ses primes, ses compteurs et les
 * shifts d'un planning déjà publié. Ces lignes bloquent maintenant la suppression (sortie des effectifs à la place).
 * Une fiche créée par erreur, avec seulement des shifts de brouillon, se supprime toujours. Données fictives.
 */
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const newEmployee = async (firstName: string) =>
  (await createEmployee(A.ctx, { establishmentId: est, team: "Salle", firstName, birthName: "Fictif" })).id;
const shift = (employeeId: string, date: string) =>
  db.insert(schema.shifts).values({
    organizationId: A.org.id,
    establishmentId: est,
    employeeId,
    team: "Salle",
    date,
    startTime: "10:00",
    endTime: "15:00",
    createdBy: A.ctx.userId!,
  });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Suppression");
  const co = await createCompany(A.ctx, { legalName: "Suppression SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Suppression Paris" })).id;
});
afterAll(async () => {
  await pool.end();
});

describe("suppression d'une fiche salarié (ARC-18)", () => {
  it("une prime bloque la suppression", async () => {
    const id = await newEmployee("Prime");
    await db.insert(schema.payrollBonuses).values({
      organizationId: A.org.id,
      establishmentId: est,
      employeeId: id,
      date: "2026-03-02",
      label: "Prime fictive",
      amountGross: "50.00",
      createdBy: A.ctx.userId!,
    });
    expect((await employeeDeletionBlockers(A.ctx, id)).join(" ")).toContain("prime ou retenue");
    await expect(deleteEmployee(A.ctx, id)).rejects.toThrow(/Suppression impossible/);
  });

  it("un shift d'une semaine publiée bloque, un shift de brouillon non", async () => {
    const id = await newEmployee("Planning");
    await shift(id, "2026-03-04");
    expect(await employeeDeletionBlockers(A.ctx, id)).toEqual([]);
    await db.insert(schema.planningWeeks).values({
      organizationId: A.org.id,
      establishmentId: est,
      weekStart: "2026-03-02",
      publishedAt: new Date(),
    });
    expect((await employeeDeletionBlockers(A.ctx, id)).join(" ")).toContain("1 shift d'un planning publié");
  });

  it("une fiche créée par erreur, avec un shift de brouillon, se supprime toujours", async () => {
    const id = await newEmployee("Erreur");
    await shift(id, "2026-04-15");
    await deleteEmployee(A.ctx, id);
    expect(await db.select().from(schema.employees).where(eq(schema.employees.id, id))).toEqual([]);
  });

  it("une preuve signée, un repas ou une formation bloque aussi, avec un message clair (C12-022)", async () => {
    const o = { organizationId: A.org.id };
    const by = { createdBy: A.ctx.userId! };
    const id = await newEmployee("Preuves");
    await db.insert(schema.staffMeals).values({
      ...o,
      ...by,
      establishmentId: est,
      employeeId: id,
      mealDate: "2026-03-02",
      dishLabel: "Plat fictif",
      pricing: "offert",
    });
    await db.insert(schema.hygieneRuleSignatures).values({
      ...o,
      establishmentId: est,
      employeeId: id,
      rulesVersion: "1",
      rulesText: "Règles fictives",
      signaturePng: Buffer.from("fictif"),
    });
    await db
      .insert(schema.employeeTrainings)
      .values({ ...o, ...by, employeeId: id, title: "Hygiène", status: "realisee", doneOn: "2026-03-02" });
    await db
      .insert(schema.absenceRequests)
      .values({ ...o, ...by, employeeId: id, kind: "conge_paye", startDate: "2026-04-01", endDate: "2026-04-02" });
    const message = await deleteEmployee(A.ctx, id).then(
      () => "supprimé",
      (e: Error) => e.message,
    );
    for (const m of ["1 repas du personnel", "1 signature des règles d'hygiène", "1 formation", "1 demande d'absence"])
      expect(message).toContain(m);
  });

  it("un pointage enregistré au même instant n'est pas emporté (C12-022)", async () => {
    const id = await newEmployee("Instant");
    let suppression: Promise<unknown> | null = null;
    await db.transaction(async (tx) => {
      await tx.insert(schema.payrollBonuses).values({
        organizationId: A.org.id,
        establishmentId: est,
        employeeId: id,
        date: "2026-03-02",
        label: "Prime fictive",
        amountGross: "50.00",
        createdBy: A.ctx.userId!,
      });
      suppression = deleteEmployee(A.ctx, id).then(
        () => "supprimé",
        (e: Error) => e.message,
      );
      await new Promise((r) => setTimeout(r, 300));
    });
    expect(await suppression).toMatch(/1 prime ou retenue/);
    expect(await db.select().from(schema.employees).where(eq(schema.employees.id, id))).toHaveLength(1);
  });

  it("chaque table reliée à la fiche est classée : bloque la suppression, ou part avec la fiche", async () => {
    const partAvecLaFiche = [
      "clock_pins",
      "employee_availabilities",
      // Signature dessinée d'avance : les documents signés avec elle bloquent déjà.
      "employee_signatures",
      "employee_skills",
      "employee_transport_requests",
      "onboarding_items",
      "planning_absences",
      "planning_notices",
      "planning_rest_prefills",
      "planning_signature_requests",
      "sales_quiz_answers",
      "sales_server_links",
    ];
    // La ligne reste, sans lien : la tablette, le candidat ou le nom écrit dessus suffisent.
    const resteSansLui = ["candidates", "employees", "tablet_devices"];
    const bloque = [
      "accident_records",
      "absence_requests",
      "clock_events",
      "employee_contracts",
      "employee_files",
      "employee_health_coverages",
      "employee_reviews",
      "employee_trainings",
      "employee_transport_allowances",
      "employee_transport_passes",
      "hour_bank_adjustments",
      "hygiene_rule_signatures",
      "leave_adjustments",
      "payroll_bonuses",
      "payroll_deductions",
      "planning_signatures",
      "privacy_requests",
      "register_entries",
      "shifts",
      "signature_requests",
      "staff_meals",
    ];
    const { rows } = await pool.query<{ t: string }>(
      `SELECT DISTINCT conrelid::regclass::text AS t FROM pg_constraint
       WHERE contype = 'f' AND confrelid = 'employees'::regclass AND confdeltype IN ('c', 'a', 'r', 'n')`,
    );
    expect(rows.map((r) => r.t).sort()).toEqual([...partAvecLaFiche, ...resteSansLui, ...bloque].sort());
    // Une table rangée dans « bloque » est vraiment comptée par le service (C12-037).
    const source = await readFile("src/lib/services/team/team-depart.ts", "utf8");
    const controle = source.slice(
      source.indexOf("function employeeDeletionBlockers"),
      source.indexOf("function deleteEmployee"),
    );
    const comptees = [...controle.matchAll(/schema\.(\w+)/g)].map((m) => {
      const table = (schema as Record<string, unknown>)[m[1]!];
      return table instanceof PgTable ? getTableName(table) : "";
    });
    for (const t of bloque) expect(comptees, t).toContain(t);
  });
});
