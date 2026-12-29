/** Planning v0.318 : repos hebdomadaire prérempli d'après les disponibilités, absences en favori, shift prédéfini avec repas compris. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { saveAvailability } from "@/lib/services/team/employee-file";
import { addShiftFromTemplate, saveShiftTemplate } from "@/lib/services/team/planning-rapide";
import { createShift } from "@/lib/services/team/planning";
import {
  moveAbsences,
  planningFavoriteAbsences,
  prefillWeeklyRest,
  removeAbsence,
  setPlanningFavoriteAbsence,
} from "@/lib/services/team/planning-absences";
import { monthPlanningData } from "@/lib/services/team/planning-export-mois";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, cook: string, waiter: string, late: string;
const TODAY = "2026-12-09"; // mercredi : semaine en cours = lundi 07/12
const MON = "2026-12-07",
  NEXT = "2026-12-14";

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Repos");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Repos SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Repos Paris" })).id;
  const contract = {
    kind: "cdi",
    startDate: "2026-11-02",
    position: "Équipier",
    weeklyHours: "35",
    hourlyRateGross: "13",
  } as const;
  cook = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Cuisine",
      firstName: "Lina",
      birthName: "Exemple",
      contract,
    })
  ).id;
  waiter = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Tom",
      birthName: "Fictif",
      contract,
    })
  ).id;
  late = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Zoé",
      birthName: "Arrivée",
      contract: { ...contract, startDate: "2026-12-16" },
    })
  ).id;
  // Lina : indisponible le lundi (1) et le mardi (2) ; Tom : le dimanche (7) ; Zoé : le lundi, mais embauchée le 16/12.
  await saveAvailability(A.ctx, cook, [
    { weekday: 1, status: "indisponible" },
    { weekday: 2, status: "indisponible" },
    { weekday: 3, status: "partiel", fromTime: "10:00", toTime: "15:00" },
  ]);
  await saveAvailability(A.ctx, waiter, [{ weekday: 7, status: "indisponible" }]);
  await saveAvailability(A.ctx, late, [
    { weekday: 1, status: "indisponible" },
    { weekday: 3, status: "indisponible" },
  ]);
});
afterAll(async () => {
  await pool.end();
});

const absOf = async (emp: string) =>
  (await db.select().from(schema.planningAbsences).where(eq(schema.planningAbsences.employeeId, emp)))
    .map((a) => `${a.date}:${a.kind}`)
    .sort();

describe("repos hebdomadaire prérempli selon les disponibilités", () => {
  it("pose un repos sur chaque jour indisponible, sauf jour déjà occupé ou hors contrat", async () => {
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: waiter,
      date: "2026-12-13",
      startTime: "10:00",
      endTime: "15:00",
    });
    expect(await prefillWeeklyRest(A.ctx, est, MON, { today: TODAY })).toBe(2);
    expect(await absOf(cook)).toEqual(["2026-12-07:repos_hebdo", "2026-12-08:repos_hebdo"]);
    expect(await absOf(waiter)).toEqual([]); // dimanche déjà planifié : on n'y touche pas
    expect(await absOf(late)).toEqual([]); // pas encore sous contrat
    const log = await db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "absence.prefill_rest")));
    expect(log).toHaveLength(1);
  });

  it("reste libre : un repos supprimé ou déplacé n'est jamais reposé", async () => {
    const rows = await db.select().from(schema.planningAbsences).where(eq(schema.planningAbsences.employeeId, cook));
    await removeAbsence(A.ctx, rows.find((r) => r.date === "2026-12-07")!.id);
    await moveAbsences(A.ctx, [rows.find((r) => r.date === "2026-12-08")!.id], { dayOffset: 2 });
    expect(await prefillWeeklyRest(A.ctx, est, MON, { today: TODAY })).toBe(0);
    expect(await absOf(cook)).toEqual(["2026-12-10:repos_hebdo"]);
    // Shift du dimanche retiré : le jour a déjà été traité, rien n'est reposé.
    await db.delete(schema.shifts).where(eq(schema.shifts.employeeId, waiter));
    expect(await prefillWeeklyRest(A.ctx, est, MON, { today: TODAY })).toBe(0);
  });

  it("semaine suivante : nouveaux jours, salarié embauché entre-temps", async () => {
    expect(await prefillWeeklyRest(A.ctx, est, NEXT, { today: TODAY })).toBe(4);
    expect(await absOf(late)).toEqual(["2026-12-16:repos_hebdo"]);
    expect(await absOf(waiter)).toEqual(["2026-12-20:repos_hebdo"]);
  });

  it("ne touche ni aux semaines passées, ni à une autre organisation, ni sans droit de gestion", async () => {
    expect(await prefillWeeklyRest(A.ctx, est, "2026-11-30", { today: TODAY })).toBe(0);
    expect(await absOf(cook)).not.toContain("2026-11-30:repos_hebdo");
    expect(
      await prefillWeeklyRest({ ...A.ctx, role: "staff", permissions: new Set(["team.view"]) }, est, "2026-12-21", {
        today: TODAY,
      }),
    ).toBe(0);
    await expect(prefillWeeklyRest(B.ctx, est, "2026-12-21", { today: TODAY })).rejects.toThrow();
    expect(await absOf(cook)).not.toContain("2026-12-21:repos_hebdo");
  });
});

describe("absences en favori", () => {
  it("repos hebdomadaire en favori par défaut, ajout et retrait audités", async () => {
    expect(await planningFavoriteAbsences(A.ctx, est)).toEqual(["repos_hebdo"]);
    await setPlanningFavoriteAbsence(A.ctx, est, "conge_paye", true);
    expect(await planningFavoriteAbsences(A.ctx, est)).toEqual(expect.arrayContaining(["repos_hebdo", "conge_paye"]));
    await setPlanningFavoriteAbsence(A.ctx, est, "repos_hebdo", false);
    expect(await planningFavoriteAbsences(A.ctx, est)).toEqual(["conge_paye"]);
    await setPlanningFavoriteAbsence(A.ctx, est, "repos_hebdo", true);
    await expect(setPlanningFavoriteAbsence(A.ctx, est, "inconnu", true)).rejects.toThrow(/inconnu/);
    await expect(setPlanningFavoriteAbsence(B.ctx, est, "maladie", true)).rejects.toThrow();
    await expect(
      setPlanningFavoriteAbsence(
        { ...A.ctx, role: "staff", permissions: new Set(["team.view"]) },
        est,
        "maladie",
        true,
      ),
    ).rejects.toThrow();
    const log = await db
      .select()
      .from(schema.auditLog)
      .where(
        and(eq(schema.auditLog.organizationId, A.org.id), eq(schema.auditLog.action, "planning.favorite_absences")),
      );
    expect(log).toHaveLength(3);
  });
});

describe("shift prédéfini avec repas sur place compris", () => {
  it("le repas suit chaque shift posé et arrive dans l'export du mois", async () => {
    const t = await saveShiftTemplate(A.ctx, null, {
      establishmentId: est,
      name: "Midi repas",
      startTime: "10:00",
      endTime: "15:00",
      breakMinutes: "30",
      meals: "1",
    });
    expect(t.meals).toBe(1);
    const s = await addShiftFromTemplate(A.ctx, t.id, { employeeId: waiter, date: "2026-12-15" });
    expect(s.meals).toBe(1);
    const plain = await saveShiftTemplate(A.ctx, null, {
      establishmentId: est,
      name: "Soir",
      startTime: "18:00",
      endTime: "23:00",
    });
    expect(plain.meals).toBe(0);
    await expect(
      saveShiftTemplate(A.ctx, null, {
        establishmentId: est,
        name: "Trop",
        startTime: "10:00",
        endTime: "15:00",
        meals: "4",
      }),
    ).rejects.toThrow(/Repas/);
    const month = await monthPlanningData(A.ctx, est, "2026-12");
    const row = month.groups.flatMap((g) => g.rows).find((r) => r.name.startsWith("Tom"))!;
    expect(row.meals).toBe(1);
  });
});

describe("favoris touchés au même instant", () => {
  it("C07-078 : quatre étoiles à la fois, aucune ne se perd", async () => {
    const kinds = ["conge_paye", "maladie", "ferie", "formation"];
    for (const k of kinds) await setPlanningFavoriteAbsence(A.ctx, est, k, false);
    await Promise.all([1, 2, 3, 4, 5, 6].map(() => pool.query("select pg_sleep(0.05)")));
    await Promise.all(kinds.map((k) => setPlanningFavoriteAbsence(A.ctx, est, k, true)));
    expect(await planningFavoriteAbsences(A.ctx, est)).toEqual(expect.arrayContaining(kinds));
  });
});
