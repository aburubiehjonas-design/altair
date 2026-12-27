import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { addContract } from "@/lib/services/team/team-contrats";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { employeeDossier } from "@/lib/services/team/hr-dossier";
import { rhInspectionCheck } from "@/lib/services/team/rh-inspection";
import { rhWatch } from "@/lib/services/team/rh-overview";
import { serviceDay } from "@/lib/team/clock";
import { addDays, mondayOf } from "@/lib/team/planning";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";

// Audit RH du 21/12, lot 2 « alertes justes » (RH-01, RH-08). Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string;
const today = serviceDay(new Date());
const monday = mondayOf(today);

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("AlertesJustes");
  const co = await createCompany(A.ctx, { legalName: "Alertes justes SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Bistrot Alertes" })).id;
  const sam = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Cuisine",
      firstName: "Sam",
      birthName: "Fictif",
      contract: {
        kind: "cdi",
        startDate: addDays(today, -200),
        position: "Cuisinier",
        weeklyHours: "35",
        hourlyRateGross: "12",
      },
    })
  ).id;
  // Cette semaine : fermeture à 23 h puis ouverture à 9 h 30 le lendemain (10 h 30 de repos).
  const d1 = monday,
    d2 = addDays(monday, 1);
  await createShift(A.ctx, { establishmentId: est, employeeId: sam, date: d1, startTime: "18:00", endTime: "23:00" });
  await createShift(A.ctx, { establishmentId: est, employeeId: sam, date: d2, startTime: "09:30", endTime: "14:00" });
  // Un jour passé du mois, prévu mais ni validé ni pointé.
  const past = addDays(today, -1);
  if (past.slice(0, 7) === today.slice(0, 7) && past !== d1 && past !== d2)
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: sam,
      date: past,
      startTime: "10:00",
      endTime: "15:00",
    });
});
afterAll(async () => {
  await pool.end();
});

describe("audit RH 21/12 · RH › À faire reprend ce qui compte", () => {
  it("retour après 60 jours d'arrêt : visite de reprise à demander, jusqu'à ce que sa date soit notée (C02-224)", async () => {
    const { id } = await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Mahé",
      birthName: "Fictif",
      contract: {
        kind: "cdi",
        startDate: addDays(today, -400),
        position: "Serveur",
        weeklyHours: "35",
        hourlyRateGross: "13",
      },
    });
    await db.insert(schema.planningAbsences).values(
      Array.from({ length: 60 }, (_, i) => ({
        organizationId: A.ctx.organizationId,
        employeeId: id,
        date: addDays(today, i - 62),
        kind: "maladie" as const,
        part: "journee",
        createdBy: A.ctx.userId,
      })),
    );
    const visit = async () =>
      (await rhWatch(A.ctx, est, today, undefined, { staffOnly: true })).items.find(
        (i) => i.key === `visite_reprise-${id}`,
      );
    expect(await visit()).toMatchObject({ severity: "orange", date: addDays(today, 6) });
    await db.update(schema.employees).set({ medicalVisitDate: today }).where(eq(schema.employees.id, id));
    expect(await visit()).toBeUndefined();
    // Dernière visite il y a plus de 5 ans, aucune date suivante : elle ne s'oublie plus (C02-234).
    const overdue = async () =>
      (await rhWatch(A.ctx, est, today, undefined, { staffOnly: true })).items.some(
        (i) => i.key === "visites-retard" && i.who?.some((w) => w.id === id),
      );
    expect(await overdue()).toBe(false);
    const setVisit = (v: Partial<typeof schema.employees.$inferInsert>) =>
      db.update(schema.employees).set(v).where(eq(schema.employees.id, id));
    await setVisit({ medicalVisitDate: addDays(today, -1840) });
    expect(await overdue()).toBe(true);
    // Une date suivante restée d'avant la visite qui vient d'être faite n'est pas un retard.
    await setVisit({ medicalVisitDate: today, medicalVisitNextDue: addDays(today, -10) });
    expect(await overdue()).toBe(false);
  });
  it("travailleur de nuit : visite à refaire après 3 ans, 5 ans pour un collègue de jour (C02-265)", async () => {
    const late = async () =>
      (await rhWatch(A.ctx, est, today, undefined, { staffOnly: true })).items
        .filter((i) => i.key === "visites-retard")
        .flatMap((i) => i.who?.map((w) => w.id) ?? []);
    const ids: string[] = [];
    for (const [firstName, startTime, endTime] of [
      ["Nuitée", "19:00", "02:00"],
      ["Jour", "10:00", "17:00"],
    ] as const) {
      const { id } = await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName,
        birthName: "Fictif",
        medicalVisitDate: addDays(today, -1200),
        contract: {
          kind: "cdi",
          startDate: addDays(today, -1200),
          position: "Serveur",
          weeklyHours: "35",
          hourlyRateGross: "13",
        },
      });
      await db.insert(schema.shifts).values(
        [1, 2, 3, 4, 5, 6].flatMap((w) =>
          [0, 1, 2].map((d) => ({
            organizationId: A.ctx.organizationId,
            establishmentId: est,
            employeeId: id,
            date: addDays(monday, d - 7 * w),
            startTime,
            endTime,
            team: "Salle",
            createdBy: A.ctx.userId,
          })),
        ),
      );
      ids.push(id);
    }
    const who = await late();
    expect(who).toContain(ids[0]);
    expect(who).not.toContain(ids[1]);
    const visit = (id: string) =>
      employeeDossier(A.ctx, id).then((d) => d.items.find((i) => i.code === "visite")?.status);
    expect(await visit(ids[0]!)).toBe("alerte");
    expect(await visit(ids[1]!)).toBe("ok");
    const month = today.slice(0, 7);
    const check = await rhInspectionCheck(A.ctx, est, { from: month, to: month });
    const piece = (id: string) => check.rows.find((r) => r.id === id)?.pieces.find((p) => p.code === "visite")?.status;
    expect(piece(ids[0]!)).toBe("alerte");
    expect(piece(ids[1]!)).toBe("ok");
  });
  it("étudiant étranger : prévenu avant 964 heures dans l'année de son titre, puis en rouge (C02-235)", async () => {
    const { id } = await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Nour",
      birthName: "Fictif",
      contract: {
        kind: "cdi",
        startDate: addDays(today, -400),
        position: "Serveur",
        weeklyHours: "24",
        hourlyRateGross: "13",
      },
    });
    const validFrom = addDays(today, -200);
    await db
      .update(schema.employees)
      .set({
        workPermits: [
          {
            type: "VLS-TS* ou Carte de séjour « Étudiant »",
            number: null,
            validFrom,
            expiry: addDays(today, 160),
            authorizationDate: null,
            pending: false,
          },
        ],
      })
      .where(eq(schema.employees.id, id));
    // 8 h par jour ; les jours d'avant le titre ne comptent pas.
    const work = (from: number, days: number) =>
      db.insert(schema.shifts).values(
        Array.from({ length: days }, (_, i) => addDays(today, from + i)).map((date) => ({
          organizationId: A.ctx.organizationId,
          establishmentId: est,
          employeeId: id,
          team: "Salle",
          date,
          startTime: "10:00",
          endTime: "18:00",
          breakMinutes: 0,
          validatedAt: new Date(),
          createdBy: A.ctx.userId,
        })),
      );
    const alert = async (ctx = A.ctx) =>
      (await rhWatch(ctx, est, today, undefined, { staffOnly: true })).items.find(
        (i) => i.key === `etudiant_heures-${id}`,
      );
    await work(-230, 30);
    await work(-200, 107);
    expect(await alert()).toBeUndefined();
    await work(-93, 13);
    const soon = await alert();
    expect(soon).toMatchObject({ severity: "orange" });
    expect(soon!.detail).toContain("960h faites ici depuis le");
    await work(-80, 1);
    expect(await alert()).toMatchObject({ severity: "rouge" });
    // Titre de séjour : donnée réservée.
    expect(await alert({ ...A.ctx, role: "manager" })).toBeUndefined();
  });
  it("mineur embauché bientôt : la visite médicale est rappelée avant son premier jour (C02-150)", async () => {
    const hire = async (firstName: string, birthDate: string) =>
      (
        await createEmployee(A.ctx, {
          establishmentId: est,
          team: "Salle",
          firstName,
          birthName: "Fictif",
          birthDate,
          contract: {
            kind: "apprentissage",
            startDate: addDays(today, 10),
            endDate: addDays(today, 370),
            position: "Commis",
            weeklyHours: "35",
            hourlyRateGross: "8",
          },
        })
      ).id;
    const young = await hire("Noé", addDays(today, -17 * 365));
    const adult = await hire("Ana", addDays(today, -25 * 365));
    const { items } = await rhWatch(A.ctx, est, today);
    expect(items.find((i) => i.key === `visite-mineur-${young}`)).toMatchObject({
      title: "Visite médicale avant l'embauche",
    });
    expect(items.some((i) => i.key === `visite-mineur-${adult}`)).toBe(false);
    expect(items.some((i) => i.key === `dpae-${young}`)).toBe(true);
  });

  it("visite médicale en retard, alertes du planning et heures à confirmer", async () => {
    const { items } = await rhWatch(A.ctx, est, today);
    const keys = items.map((i) => i.key);
    expect(keys).toContain("visites-retard");
    expect(keys).toContain("planning-alertes");
    expect(items.find((i) => i.key === "planning-alertes")!.href).toContain(`semaine=${monday}`);
    const past = addDays(today, -1);
    if (past.slice(0, 7) === today.slice(0, 7) && past !== monday && past !== addDays(monday, 1)) {
      // Le bouton ouvre une journée passée à confirmer, pas celle du jour.
      const day = items.find((i) => i.key === "heures-a-confirmer")!.href.match(/&d=(\d{4}-\d{2}-\d{2})$/)?.[1];
      expect(day && day < today).toBe(true);
    }
    // Rouge d'abord.
    expect(items[0]!.severity).toBe("rouge");
  });

  it("CDD suivi d'un CDI dès le lendemain : aucune alerte « à renouveler » (C02-044)", async () => {
    const contrat = { position: "Commis", weeklyHours: "35", hourlyRateGross: "12,5" };
    const fin = addDays(today, 10);
    const cdd = async (firstName: string) =>
      (
        await createEmployee(A.ctx, {
          establishmentId: est,
          team: "Cuisine",
          firstName,
          birthName: "Fictif",
          contract: {
            ...contrat,
            kind: "cdd",
            startDate: addDays(today, -60),
            endDate: fin,
            cddReason: "accroissement",
          },
        })
      ).id;
    const seul = await cdd("Alix"),
      suivi = await cdd("Noa");
    await addContract(A.ctx, suivi, { ...contrat, kind: "cdi", startDate: addDays(fin, 1) });
    const keys = (await rhWatch(A.ctx, est, today)).items.map((i) => i.key);
    expect(keys).toContain(`cdd-${seul}`);
    expect(keys).not.toContain(`cdd-${suivi}`);
    // Horaire changé par avenant avant le terme : le CDD finit toujours, l'alerte reste (C02-191).
    const modifie = await cdd("Lou");
    const C = schema.employeeContracts;
    const [c] = await db.select().from(C).where(eq(C.employeeId, modifie));
    await addContract(A.ctx, modifie, {
      ...contrat,
      weeklyHours: "30",
      kind: "cdd",
      cddReason: "accroissement",
      startDate: addDays(today, 5),
      endDate: fin,
      amendsId: c!.id,
    });
    const after = (await rhWatch(A.ctx, est, today)).items.find((i) => i.key === `cdd-${modifie}`);
    expect(after?.date).toBe(fin);
  });
});
