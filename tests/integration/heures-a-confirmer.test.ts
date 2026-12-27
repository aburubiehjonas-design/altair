/**
 * Heures à confirmer de l'accueil (audit vitesse 360°, lot 10) : la lecture légère donne les mêmes nombres, dans le même ordre,
 * que la préparation de paie du mois ; et la moyenne sur 12 semaines du planning, regroupée par la base, compte juste même
 * autour du changement d'heure. Données fictives.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db, pool, schema } from "@/lib/db/pool";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { closeMonth, monthCloseView } from "@/lib/services/finance/month-close";
import { rhWatch } from "@/lib/services/team/rh-overview";
import { payrollMonth, payrollToConfirm } from "@/lib/services/team/payroll";
import { getWeek } from "@/lib/services/team/planning-semaine";
import { createEmployee } from "@/lib/services/team/team";
import * as regles from "@/lib/team/planning";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, est2: string;
const qui: Record<string, string> = {};

const salarie = async (firstName: string, team: string) => {
  qui[firstName] = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team,
      firstName,
      birthName: "Fictif",
      contract: {
        kind: "cdi",
        startDate: "2026-01-05",
        position: "Équipier",
        weeklyHours: "35",
        hourlyRateGross: "13",
      },
    })
  ).id;
};
const shift = (nom: string, date: string, x: Partial<typeof schema.shifts.$inferInsert> = {}) => ({
  organizationId: A.org.id,
  establishmentId: est,
  employeeId: qui[nom]!,
  team: "Salle",
  date,
  startTime: "10:00",
  endTime: "17:00",
  breakMinutes: 30,
  createdBy: A.ctx.userId,
  ...x,
});
const pointage = (nom: string, day: string, kind: string, heure: string, status = "ok") => ({
  organizationId: A.org.id,
  establishmentId: est,
  employeeId: qui[nom]!,
  day,
  kind,
  at: new Date(`${day}T${heure}:00Z`),
  source: "borne",
  createdBy: A.ctx.userId,
  status,
});

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Confirmer");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Confirmer SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Confirmer Paris" })).id;
  est2 = (await createEstablishment(A.ctx, { companyId: co.id, name: "Confirmer Lyon" })).id;
  await salarie("Zoé", "Cuisine");
  await salarie("Ali", "Salle");
  await salarie("Bob", "Salle");
  await salarie("Eva", "Salle");
  await db.insert(schema.shifts).values([
    // Zoé : deux jours prévus sans pointage, dont un en deux services à moitié validé.
    shift("Zoé", "2026-11-03"),
    shift("Zoé", "2026-11-04", { endTime: "14:00", validatedAt: new Date("2026-11-04T20:00:00Z") }),
    shift("Zoé", "2026-11-04", { startTime: "18:00", endTime: "23:00" }),
    // Ali : un jour pointé, un jour avec un pointage à valider seulement.
    shift("Ali", "2026-11-05"),
    shift("Ali", "2026-11-06"),
    // Bob : tout validé, et un shift dans l'autre restaurant, qui ne compte pas ici.
    shift("Bob", "2026-11-05", { validatedAt: new Date("2026-11-05T20:00:00Z") }),
    shift("Bob", "2026-11-06", { establishmentId: est2 }),
    // Eva : absente ce jour-là, son shift n'est pas attendu.
    shift("Eva", "2026-11-05"),
  ]);
  await db.insert(schema.planningAbsences).values({
    organizationId: A.org.id,
    employeeId: qui.Eva!,
    date: "2026-11-05",
    kind: "maladie",
    part: "journee",
    createdBy: A.ctx.userId,
  });
  await db
    .insert(schema.clockEvents)
    .values([
      pointage("Ali", "2026-11-05", "in", "09:00"),
      pointage("Ali", "2026-11-05", "out", "16:00"),
      pointage("Ali", "2026-11-06", "in", "09:00", "a_valider"),
    ]);
});
afterAll(async () => {
  await pool.end();
});

describe("heures à confirmer", () => {
  it("mêmes nombres et même ordre que la préparation de paie", async () => {
    const attendu = (await payrollMonth(A.ctx, est, "2026-11")).rows
      .filter((r) => r.days.plannedPast || r.pendingClock)
      .map((r) => ({
        name: r.employee.name,
        plannedPast: r.days.plannedPast,
        pendingClock: r.pendingClock,
        firstPlannedPast: r.days.firstPlannedPast,
      }));
    expect(attendu.map(({ firstPlannedPast, ...r }) => ({ ...r, jour: Boolean(firstPlannedPast) }))).toEqual([
      { name: "Zoé Fictif", plannedPast: 2, pendingClock: 0, jour: true },
      { name: "Ali Fictif", plannedPast: 1, pendingClock: 1, jour: true },
    ]);
    expect(await payrollToConfirm(A.ctx, est, "2026-11")).toEqual(attendu);
    expect(await payrollToConfirm(A.ctx, est, "2026-08")).toEqual([]);
  });

  it("droits, isolation et mois contrôlés", async () => {
    await expect(payrollToConfirm({ ...A.ctx, role: "chef" }, est, "2026-11")).rejects.toThrow(PermissionDeniedError);
    await expect(payrollToConfirm(B.ctx, est, "2026-11")).rejects.toThrow();
    await expect(payrollToConfirm(A.ctx, est, "2026-13")).rejects.toThrow(/Mois/);
  });
});

describe("moyenne sur 12 semaines", () => {
  it("mêmes minutes que l'addition shift par shift, changement d'heure compris", async () => {
    // Nuits du 23 au 26 octobre 2026 : celle du 24 au 25 dure une heure de plus.
    const nuits = ["2026-10-22", "2026-10-23", "2026-10-24", "2026-10-25"].map((d) =>
      shift("Bob", d, { startTime: "20:00", endTime: "04:00" }),
    );
    await db.insert(schema.shifts).values(nuits);
    const spy = vi.spyOn(regles, "checkEmployeeWeek");
    await getWeek(A.ctx, est, "2026-11-16");
    const bob = spy.mock.calls.find(([id]) => id === qui.Bob)![5]!.previousWeeksMinutes!;
    spy.mockRestore();
    const somme = (l: Parameters<typeof regles.workedMinutes>[0][]) =>
      l.reduce((n, s) => n + regles.workedMinutes(s), 0);
    // Onze semaines du 31 août au 9 novembre : celle du 19 octobre est la 8e, celle du 2 novembre la 10e.
    expect(bob[7]).toBe(somme(nuits));
    expect(bob[9]).toBe(2 * regles.workedMinutes(shift("Bob", "2026-11-05")));
    expect(bob.reduce((a, b) => a + b, 0)).toBe(bob[7]! + bob[9]!);
  });
});

describe("À faire : le mois à payer ne disparaît pas le 1er (C02-120)", () => {
  /** Mois de la première journée ouverte par « Heures à confirmer ». */
  const premier = async (today: string) =>
    (await rhWatch(A.ctx, est, today)).items
      .find((i) => i.key === "heures-a-confirmer")
      ?.href.match(/&d=(\d{4}-\d{2})-\d{2}$/)?.[1] ?? null;

  it("repris jusqu'au 10 tant que le mois n'est pas envoyé, et tant que sa dernière semaine court", async () => {
    await db.insert(schema.shifts).values([shift("Bob", "2026-10-29")]);
    expect(await premier("2026-10-31")).toBe("2026-10");
    expect(await premier("2026-11-01")).toBe("2026-10");
    expect(await premier("2026-11-08")).toBe("2026-10");
    expect(await premier("2026-11-11")).toBe("2026-11");
    await closeMonth(A.ctx, { establishmentId: est, month: "2026-10" });
    expect(await premier("2026-11-08")).toBe("2026-11");
    // Dimanche 1er novembre : la semaine du 26 octobre n'est pas finie, même si le mois est déjà parti.
    expect(await premier("2026-11-01")).toBe("2026-10");
  });
});

describe("contrôles de fin de mois", () => {
  it("chaque lien ouvre le premier jour à regarder du mois contrôlé, pas aujourd'hui (C12-210)", async () => {
    await db
      .insert(schema.shifts)
      .values(
        ["2026-11-17", "2026-11-12"].map((d) =>
          shift("Bob", d, { validatedAt: new Date(`${d}T20:00:00Z`), noShow: true }),
        ),
      );
    const { checks } = await monthCloseView(A.ctx, est, "2026-11");
    expect(Object.fromEntries(checks.map((c) => [c.key, c.href]))).toMatchObject({
      planning: `/pointeuse/emargement?e=${est}&d=2026-11-03`,
      pointages: `/pointeuse?e=${est}&d=2026-11-06`,
      injustifiees: `/pointeuse/emargement?e=${est}&d=2026-11-12`,
      arrets: `/rh/absences?e=${est}&mois=2026-11`,
    });
  });
});
