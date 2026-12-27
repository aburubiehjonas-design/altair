import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { validateShift } from "@/lib/services/team/planning-validation";
import { payrollMonth } from "@/lib/services/team/payroll";
import { monthCloseView } from "@/lib/services/finance/month-close";
import { yearCounters } from "@/lib/services/finance/month-close-annee";
import { eq, inArray } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Audit RH du 21/12, lot 1 « paie sans oubli ». Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, noa: string;

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("PaieSansOubli");
  const co = await createCompany(A.ctx, { legalName: "Paie sans oubli SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Nuit" })).id;
  noa = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Noa",
      birthName: "Fictif",
      contract: { kind: "cdi", startDate: "2026-01-01", position: "Serveur", weeklyHours: "35", hourlyRateGross: "12" },
    })
  ).id;
  // 11 novembre (férié) : 18 h → 1 h validé ; 12 novembre : 20 h → 23 h 30 prévu seulement.
  const s = await createShift(A.ctx, {
    establishmentId: est,
    employeeId: noa,
    date: "2026-11-11",
    startTime: "18:00",
    endTime: "01:00",
  });
  await validateShift(A.ctx, s.id, {});
  await createShift(A.ctx, {
    establishmentId: est,
    employeeId: noa,
    date: "2026-11-12",
    startTime: "20:00",
    endTime: "23:30",
  });
});
afterAll(async () => {
  await pool.end();
});

describe("audit RH 21/12 · paie sans oubli", () => {
  it("heures de nuit et jour férié travaillé dans la préparation de paie", async () => {
    const p = await payrollMonth(A.ctx, est, "2026-11");
    const r = p.rows.find((x) => x.employee.id === noa)!;
    // 11/11 : 22 h → 1 h = 3 h ; 12/11 : 22 h → 23 h 30 = 1 h 30.
    expect(r.nightMin).toBe(4 * 60 + 30);
    expect(r.holidays).toEqual([
      { date: "2026-11-11", label: expect.stringMatching(/11 novembre|Armistice/), minutes: 7 * 60, afterMidnight: 60 },
    ]);
    // Mois passé : le jour d'après le planning est « non confirmé », rien n'est « à venir ».
    expect(r.days).toMatchObject({ planned: 1, plannedPast: 1 });
    expect(r.upcomingMin).toBe(0);
  });

  it("colonnes nuit et fériés dans le fichier de la comptable", async () => {
    const v = await monthCloseView(A.ctx, est, "2026-11");
    const row = v.rows.find((x) => x.employeeId === noa)!.values;
    expect(row.nuit).toBe("4,50");
    expect(row.feries).toMatch(/^11\/11 .+ 7,00 \(dont 1,00 après minuit\)$/);
  });

  it("passage d'année : la semaine du 28 décembre et les extras du 1er au 3 janvier sont comptés une fois", async () => {
    const poser = (employeeId: string, date: string, startTime: string, endTime: string) =>
      createShift(A.ctx, { establishmentId: est, employeeId, date, startTime, endTime });
    // Semaine 53 : 4 jours en décembre et 2 en janvier, 6 × 7 h = 42 h, donc 7 h au-delà de 35 h.
    for (const d of ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-02", "2027-01-03"])
      await poser(noa, d, "10:00", "17:00");
    const lea = (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName: "Léa",
        birthName: "Fictif",
        contract: {
          kind: "extra",
          startDate: "2026-12-31",
          endDate: "2027-01-31",
          position: "Extra",
          hourlyRateGross: "13",
        },
      })
    ).id;
    for (const d of ["2026-12-31", "2027-01-02", "2027-01-03", "2027-01-09"]) await poser(lea, d, "18:00", "23:00");
    const compteurs = (last: string) => yearCounters(A.ctx, [noa, lea], [], contrats, last, db);
    const contrats = await db
      .select()
      .from(schema.employeeContracts)
      .where(inArray(schema.employeeContracts.employeeId, [noa, lea]));
    const dec = await compteurs("2026-12-31");
    const jan = await compteurs("2027-01-31");
    expect(dec.overtimeYear.find((x) => x.id === noa)?.hours).toBe(7);
    expect(jan.overtimeYear.find((x) => x.id === noa)).toBeUndefined();
    expect(dec.extrasDays.find((x) => x.id === lea)?.days).toBe(1);
    expect(jan.extrasDays.find((x) => x.id === lea)?.days).toBe(3);
  });

  it("nuit du 31 décembre : les heures après minuit sont signalées au 1er janvier, sans changer le total (v0.889)", async () => {
    const zoe = (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName: "Zoé",
        birthName: "Fictif",
        contract: {
          kind: "cdi",
          startDate: "2026-01-01",
          position: "Serveur",
          weeklyHours: "35",
          hourlyRateGross: "13",
        },
      })
    ).id;
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: zoe,
      date: "2026-12-31",
      startTime: "18:00",
      endTime: "02:00",
    });
    const r = (await payrollMonth(A.ctx, est, "2026-12")).rows.find((x) => x.employee.id === zoe)!;
    expect(r.workedMin).toBe(8 * 60);
    expect(r.holidays).toEqual([
      { date: "2027-01-01", label: expect.stringMatching(/an/i), minutes: 120, eve: "2026-12-31" },
    ]);
    const row = (await monthCloseView(A.ctx, est, "2026-12")).rows.find((x) => x.employeeId === zoe)!.values;
    expect(row.feries).toMatch(/^01\/01 .+ 2,00 \(après minuit, service du 31\/12\)$/);
  });

  it("extra prêté par un autre restaurant : son nom dans l'alerte des 60 jours, pas « Salarié » (C02-106)", async () => {
    const companyId = (await db.select().from(schema.establishments).where(eq(schema.establishments.id, est)))[0]!
      .companyId;
    const host = (await createEstablishment(A.ctx, { companyId, name: "Bistrot Voisin" })).id;
    const ana = (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName: "Ana",
        birthName: "Fictif",
        contract: {
          kind: "extra",
          startDate: "2026-10-01",
          endDate: "2026-12-31",
          position: "Extra",
          hourlyRateGross: "13",
        },
      })
    ).id;
    const days = Array.from({ length: 52 }, (_, i) => new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10));
    await db.insert(schema.shifts).values(
      days.map((date) => ({
        organizationId: A.org.id,
        establishmentId: host,
        employeeId: ana,
        team: "Salle",
        date,
        startTime: "18:00",
        endTime: "22:00",
        createdBy: A.ctx.userId,
      })),
    );
    const check = (await monthCloseView(A.ctx, host, "2026-11")).checks.find((c) => c.key === "extras");
    expect(check!.detail).toMatch(/^Ana Fictif 52 j/);
  });

  it("congé de naissance de 5 jours : signalé avant l'envoi, motif caché sans droit sur l'équipe (C02-242)", async () => {
    const leo = (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName: "Leo",
        birthName: "Fictif",
        contract: {
          kind: "cdi",
          startDate: "2026-01-01",
          position: "Serveur",
          weeklyHours: "35",
          hourlyRateGross: "13",
        },
      })
    ).id;
    await db.insert(schema.planningAbsences).values(
      [16, 17, 18, 19, 20].map((d) => ({
        organizationId: A.org.id,
        employeeId: leo,
        date: `2026-11-${d}`,
        kind: "conge_naissance" as const,
        createdBy: A.ctx.userId,
      })),
    );
    const of = async (ctx: typeof A.ctx) =>
      (await monthCloseView(ctx, est, "2026-11")).checks.find((c) => c.key === "conges-familiaux");
    expect((await of(A.ctx))!.detail).toMatch(
      /^Leo Fictif : 5 jours de congé de naissance \(3 jours payés par naissance\)/,
    );
    expect(
      await of({ ...A.ctx, role: "controller", permissions: new Set(["clock.view", "clock.manage"] as const) }),
    ).toBeUndefined();
  });
});
