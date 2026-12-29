import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { addContract } from "@/lib/services/team/team-contrats";
import { createEmployee, updateEmployee } from "@/lib/services/team/team";
import { updateEmployer } from "@/lib/services/team/hr-employeur";
import {
  EmployeeFileError,
  addCoverage,
  addTransport,
  deleteTransport,
  employeeHierarchy,
  getAvailability,
  getMyAvailability,
  listCoverages,
  listTransport,
  managerCandidates,
  monthlyWorkedHours,
  periodOf,
  rectifyContract,
  saveAvailability,
  saveMyAvailability,
  setManager,
} from "@/lib/services/team/employee-file";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { availabilityChanges, readShownAvailability, shownAvailability } from "@/lib/team/availability";
import { addDays } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { makeTenant, resetTestDatabase } from "./helpers";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, boss: string, waiter: string, cook: string, contractId: string;
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Fiche");
  B = await makeTenant("Ailleurs");
  const co = await createCompany(A.ctx, { legalName: "Fiche SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Fiche Paris" })).id;
  boss = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Direction",
      firstName: "Alice",
      birthName: "Directrice",
    })
  ).id;
  waiter = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Bruno",
      birthName: "Serveur",
      contract: {
        kind: "cdi",
        startDate: "2026-09-01",
        position: "Serveur",
        weeklyHours: "35",
        hourlyRateGross: "12,50",
      },
    })
  ).id;
  cook = (
    await createEmployee(A.ctx, { establishmentId: est, team: "Cuisine", firstName: "Chloé", birthName: "Cuisine" })
  ).id;
  const [c] = await db.select().from(schema.employeeContracts).where(eq(schema.employeeContracts.employeeId, waiter));
  contractId = c!.id;
});
afterAll(async () => {
  await pool.end();
});

describe("Fiche salarié : responsable hiérarchique", () => {
  it("rattache deux salariés à un responsable : « Responsable de 2 personnes »", async () => {
    await setManager(A.ctx, waiter, boss);
    await setManager(A.ctx, cook, boss);
    const h = await employeeHierarchy(A.ctx, boss);
    expect(h.supervised.map((p) => p.firstName).sort()).toEqual(["Bruno", "Chloé"]);
    expect((await employeeHierarchy(A.ctx, waiter)).manager?.id).toBe(boss);
    const audit = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, waiter), eq(schema.auditLog.action, "employee.manager")));
    expect(audit).toHaveLength(1);
  });
  it("refuse soi-même, une boucle, une autre organisation et un rôle sans droit", async () => {
    await expect(setManager(A.ctx, boss, boss)).rejects.toThrow(EmployeeFileError);
    await expect(setManager(A.ctx, boss, waiter)).rejects.toThrow(/boucle/);
    await expect(setManager(B.ctx, waiter, null)).rejects.toThrow(EmployeeFileError);
    await expect(setManager(as("staff"), waiter, null)).rejects.toThrow(PermissionDeniedError);
    expect((await managerCandidates(A.ctx, boss)).map((c) => c.id)).not.toContain(waiter);
  });
});

describe("Fiche salarié : coordonnées tapées par le responsable (C02-302)", () => {
  const fiche = { team: "Cuisine", firstName: "Léo", birthName: "Coordonnées" };
  const refused = async (p: Promise<unknown>) =>
    p.then(
      () => null,
      (e: { issues?: { path: PropertyKey[] }[] }) => e.issues?.map((i) => i.path.join(".")),
    );
  it("création et correction : code postal et téléphones contrôlés, case par case", async () => {
    const base = { ...fiche, establishmentId: est };
    expect(await refused(createEmployee(A.ctx, { ...base, postalCode: "7501", phone: "0612" }))).toEqual([
      "phone",
      "postalCode",
    ]);
    expect(await refused(createEmployee(A.ctx, { ...base, birthDate: todayParis() }))).toEqual(["birthDate"]);
    const contract = { kind: "cdi" as const, startDate: "2162-01-05", position: "Serveur", weeklyHours: "35" };
    const far = createEmployee(A.ctx, { ...base, contract: { ...contract, hourlyRateGross: "13" } });
    expect(await refused(far)).toEqual(["startDate"]);
    const { id } = await createEmployee(A.ctx, { ...base, postalCode: "75 011", phone: "06 12 34 56 78" });
    expect(await refused(updateEmployee(A.ctx, id, { ...base, postalCode: "abc", emergencyPhone: "12" }))).toEqual([
      "postalCode",
      "emergencyPhone",
    ]);
    // Une ancienne valeur mal écrite, laissée telle quelle, n'empêche pas de corriger la ville.
    await db.update(schema.employees).set({ postalCode: "7501" }).where(eq(schema.employees.id, id));
    await updateEmployee(A.ctx, id, { ...base, postalCode: "7501", city: "Paris" });
    const [row] = await db.select().from(schema.employees).where(eq(schema.employees.id, id));
    expect(row).toMatchObject({ postalCode: "7501", city: "Paris" });
    await db.delete(schema.employees).where(eq(schema.employees.id, id));
  });
  it("mentions employeur : code postal du restaurant à 5 chiffres", async () => {
    expect(await refused(updateEmployer(A.ctx, est, { postalCode: "7501" }))).toEqual(["postalCode"]);
    await updateEmployer(A.ctx, est, { postalCode: "75 011" });
    const [e] = await db.select().from(schema.establishments).where(eq(schema.establishments.id, est));
    expect(e!.postalCode).toBe("75011");
  });
});

describe("Fiche salarié : temps de travail et disponibilités", () => {
  it("additionne les heures par mois (planning, puis shift validé), jusqu'à aujourd'hui", async () => {
    const base = {
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      employeeId: waiter,
      team: "Salle",
      createdBy: A.ctx.userId,
    };
    await db.insert(schema.shifts).values([
      { ...base, date: "2026-10-05", startTime: "10:00", endTime: "15:00", breakMinutes: 30 },
      {
        ...base,
        date: "2026-11-02",
        startTime: "18:00",
        endTime: "23:00",
        breakMinutes: 0,
        actualStart: "18:00",
        actualEnd: "23:30",
        actualBreakMinutes: 0,
        validatedAt: new Date(),
      },
      { ...base, date: "2026-11-20", startTime: "10:00", endTime: "14:00", breakMinutes: 0 },
    ]);
    const months = await monthlyWorkedHours(A.ctx, waiter, { months: 4, today: "2026-11-10" });
    expect(months.map((m) => [m.month, m.minutes])).toEqual([
      ["2026-11", 330],
      ["2026-10", 270],
    ]);
    expect(months[0]!.partial).toBe(true);
  });
  it("sept jours disponibles par défaut ; un créneau exige ses heures", async () => {
    expect((await getAvailability(A.ctx, waiter)).every((d) => d.status === "disponible" && !d.set)).toBe(true);
    await expect(
      saveAvailability(A.ctx, waiter, [{ weekday: 2, status: "partiel", fromTime: "", toTime: "" }]),
    ).rejects.toThrow(/Mardi/);
    await saveAvailability(A.ctx, waiter, [
      { weekday: 1, status: "indisponible", note: "Cours le lundi" },
      { weekday: 6, status: "partiel", fromTime: "18:00", toTime: "23:59" },
    ]);
    const days = await getAvailability(A.ctx, waiter);
    expect(days[0]).toMatchObject({ status: "indisponible", note: "Cours le lundi" });
    expect(days[5]).toMatchObject({ status: "partiel", fromTime: "18:00", toTime: "23:59" });
    await expect(saveAvailability(as("staff"), waiter, [])).rejects.toThrow(PermissionDeniedError);
  });
  it("deux écrans ouverts : chacun n'enregistre que les jours qu'il a changés (appli Planning, tour 43)", async () => {
    const week = (over: Record<number, string>) =>
      [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
        weekday,
        status: (over[weekday] ?? "disponible") as "disponible",
        fromTime: "",
        toTime: "",
        note: "",
      }));
    await saveAvailability(A.ctx, cook, week({}));
    const shown = readShownAvailability(shownAvailability(await getAvailability(A.ctx, cook)));
    await saveAvailability(A.ctx, cook, week({ 5: "indisponible" }), db, shown);
    await saveAvailability(A.ctx, cook, week({ 6: "indisponible" }), db, shown);
    const after = await getAvailability(A.ctx, cook);
    expect(after.filter((d) => d.status === "indisponible").map((d) => d.weekday)).toEqual([5, 6]);
    // Le même jour changé des deux côtés : le dernier enregistré gagne ; et revenir à « disponible » reste possible.
    const now = readShownAvailability(shownAvailability(after));
    await saveAvailability(A.ctx, cook, week({ 6: "indisponible" }), db, now);
    expect((await getAvailability(A.ctx, cook))[4]!.status).toBe("disponible");
    expect(readShownAvailability("pas du json")).toBeNull();
  });
  // Audit 60 métiers A-15 (v0.559) : le salarié déclare lui-même ses disponibilités depuis « Mon espace ».
  it("ce qui change dans les disponibilités est nommé, sans la remarque (appli Planning, tour 82)", () => {
    const days = ["Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi", "Dimanche"];
    const before = [
      { weekday: 1, status: "indisponible" },
      { weekday: 2, status: "partiel", fromTime: "18:00:00", toTime: "23:00:00" },
    ];
    const after = [
      { weekday: 1, status: "disponible" },
      { weekday: 2, status: "partiel", fromTime: "18:00", toTime: "23:00", note: "privé" },
      { weekday: 3, status: "disponible", note: "privé" },
      { weekday: 6, status: "partiel", fromTime: "10:00", toTime: "15:00" },
    ];
    expect(availabilityChanges(before, after, days)).toBe("lundi : disponible, samedi : 10:00 à 15:00");
  });

  it("le salarié relié à sa fiche déclare ses propres disponibilités", async () => {
    const me = as("staff");
    expect(await getMyAvailability(me)).toBeNull();
    await expect(saveMyAvailability(me, [])).rejects.toThrow(EmployeeFileError);
    await db.update(schema.employees).set({ userId: A.ctx.userId }).where(eq(schema.employees.id, waiter));
    try {
      await saveMyAvailability(me, [{ weekday: 3, status: "indisponible", note: "Fac" }]);
      const mine = await getMyAvailability(me);
      expect(mine?.[2]).toMatchObject({ status: "indisponible", note: "Fac", set: true });
      expect((await getAvailability(A.ctx, waiter))[0]).toMatchObject({ status: "disponible", set: false });
      const [log] = await db
        .select()
        .from(schema.auditLog)
        .where(and(eq(schema.auditLog.action, "employee.availability_self"), eq(schema.auditLog.entityId, waiter)));
      expect(log).toBeTruthy();
    } finally {
      await db.update(schema.employees).set({ userId: null }).where(eq(schema.employees.id, waiter));
    }
  });
});

describe("Fiche salarié : contrat, mutuelle, transport", () => {
  it("rectifie un contrat sans avenant, motif obligatoire, journal avant / après", async () => {
    await expect(
      rectifyContract(A.ctx, contractId, {
        position: "Chef de rang",
        category: "employe",
        timeMeasure: "heures",
        reason: "",
      }),
    ).rejects.toThrow();
    await expect(
      rectifyContract(A.ctx, contractId, {
        position: "Serveur",
        category: "employe",
        timeMeasure: "jours",
        reason: "Forfait",
      }),
    ).rejects.toThrow(/cadres/);
    const row = await rectifyContract(A.ctx, contractId, {
      position: "Chef de rang",
      level: "II",
      step: "1",
      category: "employe",
      timeMeasure: "heures",
      reason: "Faute de frappe dans le poste",
    });
    expect(row.position).toBe("Chef de rang");
    expect(row.weeklyHours).toBe("35.00");
    const [audit] = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.entityId, contractId), eq(schema.auditLog.action, "contract.rectify")));
    expect(audit!.reason).toBe("Faute de frappe dans le poste");
  });
  it("enregistre une mutuelle et une dispense motivée", async () => {
    await expect(addCoverage(A.ctx, waiter, { kind: "adhesion", startDate: "2026-09-01" })).rejects.toThrow();
    await expect(addCoverage(A.ctx, waiter, { kind: "dispense", startDate: "2026-09-01" })).rejects.toThrow();
    await addCoverage(A.ctx, waiter, {
      kind: "adhesion",
      contractId,
      insurer: "Mutuelle fictive",
      employerShare: "25,50",
      employeeShare: "20",
      startDate: "2026-09-01",
    });
    await addCoverage(A.ctx, waiter, { kind: "dispense", dispenseReason: "ayant_droit", startDate: "2027-01-01" });
    const rows = await listCoverages(A.ctx, waiter);
    expect(rows.map((r) => periodOf(r, "2026-12-05")).sort()).toEqual(["en_cours", "futur"]);
    expect(rows.find((r) => r.kind === "adhesion")!.employerShare).toBe("25.5000");
    await expect(listCoverages(B.ctx, waiter)).rejects.toThrow(EmployeeFileError);
  });
  it("ajoute puis supprime une indemnité de transport", async () => {
    await expect(
      addTransport(A.ctx, waiter, { kind: "transports_publics", monthlyAmount: "abc", startDate: "2026-09-01" }),
    ).rejects.toThrow();
    const t = await addTransport(A.ctx, waiter, {
      kind: "transports_publics",
      label: "Abonnement mensuel",
      monthlyAmount: "45,10",
      startDate: "2026-09-01",
    });
    expect(await listTransport(A.ctx, waiter)).toMatchObject([{ monthlyAmount: "45.1000" }]);
    // Le chef voit l'équipe, pas les montants versés (C02-138).
    expect(await listTransport({ ...A.ctx, role: "chef" }, waiter)).toMatchObject([
      { label: "Abonnement mensuel", monthlyAmount: null },
    ]);
    await expect(deleteTransport(B.ctx, t.id)).rejects.toThrow(EmployeeFileError);
    await deleteTransport(A.ctx, t.id);
    expect(await listTransport(A.ctx, waiter)).toHaveLength(0);
  });
  it("un avenant reprend la mesure du temps de travail par défaut (heures)", async () => {
    const av = await addContract(A.ctx, waiter, {
      kind: "cdi",
      startDate: addDays(todayParis(), 40), // une date écrite en dur finit par être passée (CA02-15)
      position: "Chef de rang",
      weeklyHours: "39",
      hourlyRateGross: "13",
      amendsId: contractId,
    } as never);
    expect(av.timeMeasure).toBe("heures");
  });
});
