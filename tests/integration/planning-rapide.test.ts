import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { saveMailSettings } from "@/lib/services/core/mail";
import {
  addShiftFromTemplate,
  clockedTimesForWeek,
  deleteShiftTemplate,
  deleteShifts,
  deleteShiftsById,
  listShiftTemplates,
  moveShift,
  saveShiftTemplate,
  suggestShiftTemplates,
} from "@/lib/services/team/planning-rapide";
import { restoreShifts, shiftStates } from "@/lib/services/team/planning-retablir";
import { createShift } from "@/lib/services/team/planning";
import { setWeekPublished } from "@/lib/services/team/planning-publication";
import { cumulativeBalances } from "@/lib/services/team/planning-cumuls";
import { getWeek } from "@/lib/services/team/planning-semaine";
import { validateShift } from "@/lib/services/team/planning-validation";
import { weekPlanningPdf } from "@/lib/services/team/planning-impression";
import { shiftColor, teamColor } from "@/lib/team/planning";
import { makeTenant, resetTestDatabase } from "./helpers";
import { aLaDate } from "../aides/horloge";

aLaDate("2026-12-28T11:00:00Z");

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, cook: string, waiter: string, waiter2: string;
const MON = "2026-11-16"; // semaine passée : les shifts peuvent être validés

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Rapide");
  B = await makeTenant("Ailleurs");
  const co = await createCompany(A.ctx, { legalName: "Rapide SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Rapide Paris" })).id;
  const contract = (h: string) =>
    ({ kind: "cdi", startDate: "2026-11-02", position: "Équipier", weeklyHours: h, hourlyRateGross: "13" }) as const;
  cook = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Cuisine",
      firstName: "Lina",
      birthName: "Exemple",
      email: "lina@test.local",
      contract: contract("35"),
    })
  ).id;
  waiter = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Tom",
      birthName: "Fictif",
      email: "tom@test.local",
      contract: contract("35"),
    })
  ).id;
  waiter2 = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Zoé",
      birthName: "Fictive",
      contract: contract("35"),
    })
  ).id;
});
afterAll(async () => {
  await pool.end();
});

describe("shifts prédéfinis", () => {
  it("création, pose en un clic, couleur, isolation", async () => {
    await expect(
      saveShiftTemplate(A.ctx, null, { establishmentId: est, name: "", startTime: "10:00", endTime: "15:00" }),
    ).rejects.toThrow(/Nom/);
    await expect(
      saveShiftTemplate(A.ctx, null, {
        establishmentId: est,
        name: "X",
        startTime: "10:00",
        endTime: "15:00",
        color: "fuchsia",
      }),
    ).rejects.toThrow(/Couleur/);
    const t = await saveShiftTemplate(A.ctx, null, {
      establishmentId: est,
      name: "Matin",
      team: "Cuisine",
      startTime: "07:00",
      endTime: "17:00",
      breakMinutes: "30",
      color: "orange",
    });
    expect(await listShiftTemplates(A.ctx, est)).toHaveLength(1);
    await expect(listShiftTemplates(B.ctx, est)).rejects.toThrow();
    const s = await addShiftFromTemplate(A.ctx, t.id, { employeeId: cook, date: MON });
    expect(s).toMatchObject({
      startTime: "07:00",
      endTime: "17:00",
      breakMinutes: 30,
      tag: "Matin",
      color: "orange",
      team: "Cuisine",
    });
    await expect(addShiftFromTemplate(B.ctx, t.id, { employeeId: cook, date: MON })).rejects.toThrow();
    const updated = await saveShiftTemplate(A.ctx, t.id, {
      establishmentId: est,
      name: "Matin long",
      team: "Cuisine",
      startTime: "07:00",
      endTime: "18:00",
      breakMinutes: "30",
    });
    expect(updated.endTime).toBe("18:00");
    await deleteShiftTemplate(A.ctx, t.id);
    expect(await listShiftTemplates(A.ctx, est)).toHaveLength(0);
  });

  it("horaire type au nom long (31 à 40 lettres) : il se pose, et « Annuler » sait remettre le shift (C12-252)", async () => {
    const name = "Service du midi en terrasse, renfort";
    expect(name.length).toBeGreaterThan(30);
    const t = await saveShiftTemplate(A.ctx, null, {
      establishmentId: est,
      name,
      startTime: "11:00",
      endTime: "15:00",
    });
    const day = "2026-11-20";
    const x = await addShiftFromTemplate(A.ctx, t.id, { employeeId: waiter, date: day });
    expect(x!.tag).toBe(name);
    const [state] = (await shiftStates(A.ctx, est, day, day)).filter((r) => r.id === x!.id);
    await deleteShiftsById(A.ctx, [x!.id]);
    await restoreShifts(A.ctx, est, { put: [state], remove: [] });
    expect((await shiftStates(A.ctx, est, day, day)).find((r) => r.id === x!.id)?.tag).toBe(name);
    await deleteShiftsById(A.ctx, [x!.id]);
    await deleteShiftTemplate(A.ctx, t.id);
  });

  it("coupure (v0.273) : reprise et fin, posée en deux shifts le même jour ; un repas ajouté garde la couleur du shift", async () => {
    await expect(
      saveShiftTemplate(A.ctx, null, {
        establishmentId: est,
        name: "Coupure",
        startTime: "10:00",
        endTime: "14:30",
        resumeStart: "18:30",
      }),
    ).rejects.toThrow(/reprise et la fin/);
    await expect(
      saveShiftTemplate(A.ctx, null, {
        establishmentId: est,
        name: "Coupure",
        startTime: "10:00",
        endTime: "14:30",
        resumeStart: "14:00",
        resumeEnd: "23:00",
      }),
    ).rejects.toThrow(/après la fin/);
    const t = await saveShiftTemplate(A.ctx, null, {
      establishmentId: est,
      name: "Coupure",
      team: "Salle",
      startTime: "10:00",
      endTime: "14:30",
      resumeStart: "18:30",
      resumeEnd: "23:00",
      color: "violet",
    });
    expect(t).toMatchObject({ resumeStart: "18:30", resumeEnd: "23:00" });
    const day = "2026-11-19";
    const first = await addShiftFromTemplate(A.ctx, t.id, { employeeId: waiter2, date: day });
    expect(first).toMatchObject({ startTime: "10:00", endTime: "14:30" });
    const rows = await db
      .select()
      .from(schema.shifts)
      .where(and(eq(schema.shifts.employeeId, waiter2), eq(schema.shifts.date, day)));
    expect(rows.map((r) => `${r.startTime}-${r.endTime}-${r.color}`).sort()).toEqual([
      "10:00-14:30-violet",
      "18:30-23:00-violet",
    ]);
    // Fenêtre rapide du planning : couleur et note non transmises → gardées (bug du 08/12 : un repas changeait la couleur).
    const { updateShift } = await import("@/lib/services/team/planning");
    const u = await updateShift(A.ctx, first.id, {
      establishmentId: est,
      employeeId: waiter2,
      team: null,
      date: day,
      startTime: "10:00",
      endTime: "14:30",
      breakMinutes: "0",
      tag: "Coupure",
      meals: "1",
    });
    expect(u).toMatchObject({ color: "violet", meals: 1 });
    await deleteShiftTemplate(A.ctx, t.id);
    await db.delete(schema.shifts).where(and(eq(schema.shifts.employeeId, waiter2), eq(schema.shifts.date, day)));
  });

  it("suggère les horaires posés au moins 3 fois, sans rien créer", async () => {
    for (const d of ["2026-11-17", "2026-11-18", "2026-11-19"])
      await createShift(A.ctx, {
        establishmentId: est,
        employeeId: waiter,
        date: d,
        startTime: "11:00",
        endTime: "22:00",
        breakMinutes: "30",
        tag: "Fermeture",
      });
    const sug = await suggestShiftTemplates(A.ctx, est, "2026-11-30");
    expect(sug.find((x) => x.startTime === "11:00" && x.endTime === "22:00")).toMatchObject({
      team: "Salle",
      n: 3,
      tag: "Fermeture",
    });
    expect(await listShiftTemplates(A.ctx, est)).toHaveLength(0);
  });
});

describe("fin de contrat (v0.283)", () => {
  it("plus de shift après la fin du contrat ; un nouveau contrat les rouvre", async () => {
    const { addContract, endContract } = await import("@/lib/services/team/team-contrats");
    const { getEmployee } = await import("@/lib/services/team/team-lecture");
    const id = (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName: "Noé",
        birthName: "Sortant",
        contract: {
          kind: "cdi",
          startDate: "2026-11-02",
          position: "Équipier",
          weeklyHours: "35",
          hourlyRateGross: "13",
        },
      })
    ).id;
    const c = (await getEmployee(A.ctx, id))!.contracts[0]!;
    await endContract(A.ctx, c.id, { endDate: "2027-02-10", endReason: "demission" });
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: id,
      date: "2027-02-10",
      startTime: "10:00",
      endTime: "15:00",
    });
    await expect(
      createShift(A.ctx, {
        establishmentId: est,
        employeeId: id,
        date: "2027-02-11",
        startTime: "10:00",
        endTime: "15:00",
      }),
    ).rejects.toThrow(/Contrat terminé le 10\/02\/2027/);
    await addContract(A.ctx, id, {
      kind: "cdi",
      startDate: "2027-03-01",
      position: "Équipier",
      weeklyHours: "35",
      hourlyRateGross: "13",
    });
    await expect(
      createShift(A.ctx, {
        establishmentId: est,
        employeeId: id,
        date: "2027-02-20",
        startTime: "10:00",
        endTime: "15:00",
      }),
    ).rejects.toThrow(/Contrat terminé/);
    await createShift(A.ctx, {
      establishmentId: est,
      employeeId: id,
      date: "2027-03-02",
      startTime: "10:00",
      endTime: "15:00",
    });
  });
});

describe("glisser-déposer et suppression en masse", () => {
  it("déplace vers un autre salarié et un autre jour, copie, déplace aussi un shift validé (heures réelles suivies)", async () => {
    const s = await createShift(A.ctx, {
      establishmentId: est,
      employeeId: waiter,
      date: "2026-11-20",
      startTime: "18:00",
      endTime: "23:00",
    });
    const moved = await moveShift(A.ctx, s.id, { employeeId: waiter2, date: "2026-11-21" });
    expect(moved).toMatchObject({ id: s.id, employeeId: waiter2, date: "2026-11-21", startTime: "18:00" });
    const retimed = await moveShift(A.ctx, s.id, { startTime: "18:30", endTime: "23:30" });
    expect(retimed).toMatchObject({ startTime: "18:30", endTime: "23:30", employeeId: waiter2 });
    const copy = await moveShift(A.ctx, s.id, { employeeId: null, team: "Salle", date: "2026-11-22", copy: true });
    expect(copy.id).not.toBe(s.id);
    expect(copy).toMatchObject({ employeeId: null, team: "Salle", date: "2026-11-22" });
    await validateShift(A.ctx, s.id, {});
    const vMoved = await moveShift(A.ctx, s.id, { date: "2026-11-20", startTime: "19:00", endTime: "23:00" });
    expect(vMoved).toMatchObject({ date: "2026-11-20", actualStart: "19:00", actualEnd: "23:00" });
    expect(vMoved.validatedAt).not.toBeNull();
    await moveShift(A.ctx, s.id, { date: "2026-11-21", startTime: "18:30", endTime: "23:30" });
    await expect(moveShift(B.ctx, copy.id, { date: "2026-11-20" })).rejects.toThrow();
  });

  it("supprime les shifts de plusieurs personnes sur plusieurs jours, validés compris", async () => {
    const before = (await getWeek(A.ctx, est, MON)).rows.flatMap((r) => r.shifts);
    const r = await deleteShifts(A.ctx, est, {
      employeeIds: [waiter, waiter2],
      dates: ["2026-11-17", "2026-11-18", "2026-11-21"],
      includeUnassigned: true,
    });
    expect(r).toEqual({ deleted: 3, deletedValidated: 1 });
    const after = await getWeek(A.ctx, est, MON);
    expect(after.rows.flatMap((x) => x.shifts)).toHaveLength(before.length - 3);
    expect(after.unassigned).toHaveLength(1); // le 22, pas dans les jours choisis
    await expect(deleteShifts(A.ctx, est, { employeeIds: [], dates: [MON] })).rejects.toThrow(/au moins un salarié/);
    await expect(deleteShifts(A.ctx, est, { employeeIds: [waiter], dates: [] })).rejects.toThrow(/au moins un jour/);
    await expect(deleteShifts(B.ctx, est, { employeeIds: [waiter], dates: [MON] })).rejects.toThrow();
  });
});

describe("publication", () => {
  it("publier envoie les horaires, dépublier prévient que le planning est retiré", async () => {
    await saveMailSettings(
      A.ctx,
      { address: "resto@gmail.com", senderName: "Rapide", appPassword: "abcd efgh ijkl mnop" },
      "https://altair.test",
    );
    const pub = await setWeekPublished(A.ctx, est, MON, true);
    expect(pub.emailed).toBe(2); // Lina et Tom ont un e-mail ; Zoé non
    const un = await setWeekPublished(A.ctx, est, MON, false);
    expect(un.emailed).toBe(2);
    const mails = await db
      .select()
      .from(schema.emailOutbox)
      .where(and(eq(schema.emailOutbox.organizationId, A.org.id), eq(schema.emailOutbox.kind, "planning")));
    expect(mails.filter((m) => /Planning retiré/.test(m.subject))).toHaveLength(2);
    // Un brouillon jamais publié ne prévient personne.
    expect((await setWeekPublished(A.ctx, est, "2026-12-07", false)).emailed).toBe(0);
    expect((await getWeek(A.ctx, est, MON)).status).toBe("brouillon");
  });
});

describe("heures réelles et compteurs", () => {
  it("heures pointées visibles des seuls rôles qui voient la pointeuse", async () => {
    await db.insert(schema.clockEvents).values([
      {
        organizationId: A.org.id,
        establishmentId: est,
        employeeId: cook,
        kind: "in",
        at: new Date("2026-11-16T07:04:00+01:00"),
        day: MON,
        source: "manuel",
        status: "ok",
        createdBy: A.ctx.userId,
      },
      {
        organizationId: A.org.id,
        establishmentId: est,
        employeeId: cook,
        kind: "out",
        at: new Date("2026-11-16T17:02:00+01:00"),
        day: MON,
        source: "manuel",
        status: "ok",
        createdBy: A.ctx.userId,
      },
    ]);
    const map = await clockedTimesForWeek(A.ctx, est, MON);
    expect(map!.get(`${cook}|${MON}`)).toMatchObject({ label: "07:04–17:02", minutes: 598, open: false });
    expect(await clockedTimesForWeek({ ...A.ctx, role: "staff" }, est, MON)).toBeNull();
    expect(
      await clockedTimesForWeek({ ...A.ctx, role: "manager", permissions: new Set(["team.view"]) }, est, MON),
    ).toBeNull();
  });

  it("cumul d'écart avec le contrat depuis la première semaine planifiée", async () => {
    const b = await cumulativeBalances(A.ctx, est, MON);
    // Contrat de 35 h depuis le 02/11, mais rien n'est planifié avant la semaine du 16/11 : 1 semaine due (35 h) ;
    // le shift de 9 h 30 pas encore validé a été pointé 9 h 58 : ce sont les heures pointées qui comptent (K-830).
    expect(b.get(cook)).toEqual({ minutes: 598 - 35 * 60, since: "2026-11-16" });
  });

  it("couleurs : celle du shift, sinon celle de l'équipe", () => {
    expect(teamColor("Cuisine")).toBe("orange");
    expect(teamColor("Salle")).toBe("bleu");
    expect(shiftColor({ team: "Salle", color: "vert" }).key).toBe("vert");
    expect(shiftColor({ team: "Salle", color: "inconnue" }).key).toBe("bleu");
  });
});

describe("impression", () => {
  it("PDF de la semaine, toutes équipes ou une seule", async () => {
    const all = await weekPlanningPdf(A.ctx, est, MON);
    expect(all.fileName).toBe(`planning-${MON}.pdf`);
    const doc = await PDFDocument.load(all.bytes);
    expect(doc.getPageCount()).toBeGreaterThanOrEqual(1);
    expect(doc.getTitle()).toContain("Rapide Paris");
    const cuisine = await weekPlanningPdf(A.ctx, est, MON, { team: "Cuisine" });
    expect(cuisine.fileName).toBe(`planning-${MON}-cuisine.pdf`);
    await expect(weekPlanningPdf(B.ctx, est, MON)).rejects.toThrow();
  });
});
