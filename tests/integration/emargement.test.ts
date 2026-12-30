import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { validateShift } from "@/lib/services/team/planning-validation";
import { addManualEvent, cancelEvent, validatedHoursNotice } from "@/lib/services/team/clock-corrections";
import { applyToPlanning, approveDay, pendingPunchDays } from "@/lib/services/team/clock-validation";
import { dayBoard, weekBoard } from "@/lib/services/team/clock-tableaux";
import { ClockError } from "@/lib/services/team/clock-commun";
import {
  clockEventSignature,
  getPhotoMode,
  kioskPhotoNeeded,
  punchSignature,
  setPhotoMode,
} from "@/lib/services/team/clock-preuves";
import { punch } from "@/lib/services/team/clock";
import {
  EmargementError,
  emargementDay,
  kioskBoard,
  reopenEmargement,
  validateEmargement,
} from "@/lib/services/team/emargement";
import { payrollMonth } from "@/lib/services/team/payroll";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";
import { testJpeg, testPng } from "../fixtures/png";

// Données fictives uniquement.
let A: Awaited<ReturnType<typeof makeTenant>>;
let B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, autre: string, ana: string, bob: string, cyd: string, dan: string;
const DAY = "2026-11-24";
const t = (hhmm: string) => new Date(`${DAY}T${hhmm}:00+01:00`);
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });
// PNG minimal (signature 89 50 4E 47 0D 0A 1A 0A) : suffit au contrôle de type.
const PNG = testPng();
const JPEG = testJpeg();
const contract = {
  kind: "cdi" as const,
  startDate: "2026-01-01",
  position: "Serveur",
  weeklyHours: "35",
  hourlyRateGross: "12",
};

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Emargement");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Emargement SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Emargement Paris" })).id;
  autre = (await createEstablishment(A.ctx, { companyId: co.id, name: "Emargement Lyon" })).id;
  ana = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Ana",
      birthName: "Exemple",
      contract,
    })
  ).id;
  bob = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Bob",
      birthName: "Fictif",
      contract,
    })
  ).id;
  cyd = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Cuisine",
      firstName: "Cyd",
      birthName: "Essai",
      contract,
    })
  ).id;
  dan = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Cuisine",
      firstName: "Dan",
      birthName: "Test",
      contract,
    })
  ).id;
  await createShift(A.ctx, {
    establishmentId: est,
    employeeId: ana,
    date: DAY,
    startTime: "11:00",
    endTime: "22:00",
    breakMinutes: 30,
  });
  await createShift(A.ctx, {
    establishmentId: est,
    employeeId: bob,
    date: DAY,
    startTime: "12:00",
    endTime: "22:00",
    breakMinutes: 30,
  });
  // Cyd en coupure : midi et soir.
  await createShift(A.ctx, {
    establishmentId: est,
    employeeId: cyd,
    date: DAY,
    startTime: "10:00",
    endTime: "15:00",
    breakMinutes: 0,
  });
  await createShift(A.ctx, {
    establishmentId: est,
    employeeId: cyd,
    date: DAY,
    startTime: "18:00",
    endTime: "23:00",
    breakMinutes: 0,
  });
});
afterAll(async () => {
  await pool.end();
});

describe("Émargement", () => {
  it("borne : shifts du jour, retards, salarié sans shift, sans donnée sensible", async () => {
    const kitchen = as("cuisine");
    await punch(kitchen, { establishmentId: est, employeeId: ana, kind: "in" }, t("11:12"), undefined, JPEG, {
      signature: PNG,
    });
    const b = await kioskBoard(kitchen, est, t("12:30"));
    expect(b.day).toBe(DAY);
    const card = (id: string) => b.cards.find((c) => c.employeeId === id)!;
    expect(card(ana)).toMatchObject({
      name: "Ana EXEMPLE",
      initials: "AE",
      status: "en_cours",
      clocked: { in: "11:12", out: null },
      next: ["break_start", "out"],
    });
    expect(card(bob)).toMatchObject({
      status: "en_retard",
      planned: [{ start: "12:00", end: "22:00", breakMinutes: 30 }],
    });
    expect(card(cyd).planned).toHaveLength(2);
    expect(card(dan)).toMatchObject({ status: "sans_shift", planned: [] });
    expect(b.late).toBe(2); // Bob et Cyd (10 h)
    expect(JSON.stringify(b)).not.toMatch(/hourlyRate|birthDate|email/);
    await expect(kioskBoard(as("staff"), est, t("12:30"))).rejects.toThrow(PermissionDeniedError);
    await expect(kioskBoard(B.ctx, est, t("12:30"))).rejects.toThrow();
  });

  it("borne sans code : signature obligatoire, photo selon le réglage (jamais, au hasard, toujours)", async () => {
    const eve = (
      await createEmployee(A.ctx, {
        establishmentId: est,
        team: "Salle",
        firstName: "Eve",
        birthName: "Sanscode",
        contract,
      })
    ).id;
    const at = new Date("2026-11-25T11:00:00+01:00"),
      later = new Date("2026-11-25T15:00:00+01:00");
    const kitchen = as("cuisine");
    // Par défaut « au hasard » (CNIL : pas de photo systématique).
    expect(await getPhotoMode(kitchen, est)).toBe("hasard");
    expect((await kioskBoard(kitchen, est, at)).photoMode).toBe("hasard");
    await expect(punch(kitchen, { establishmentId: est, employeeId: eve, kind: "in" }, at)).rejects.toThrow(
      "Signature obligatoire pour pointer.",
    );
    await expect(
      punch(kitchen, { establishmentId: est, employeeId: eve, kind: "in" }, at, undefined, JPEG),
    ).rejects.toThrow(/Signature obligatoire/);
    // A-28 (v0.560) : tirage au sort fait par le serveur, figé jusqu'au prochain pointage.
    const ask = { establishmentId: est, employeeId: eve, kind: "in" as const };
    const drawn = await kioskPhotoNeeded(kitchen, ask);
    for (let i = 0; i < 5; i++) expect(await kioskPhotoNeeded(kitchen, ask)).toBe(drawn);
    await expect(kioskPhotoNeeded(B.ctx, ask)).rejects.toThrow();
    const r = await punch(kitchen, { establishmentId: est, employeeId: eve, kind: "in" }, at, undefined, null, {
      signature: PNG,
    });
    expect(r).toMatchObject({ firstName: "Eve", kind: "in", photo: false, signature: true });
    // Photo tirée mais absente : le pointage passe, le journal le garde.
    const missing = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "clock.photo_missing"));
    expect(missing.some((m) => m.entityId === r.id)).toBe(drawn);
    // « À chaque pointage » : la photo redevient obligatoire.
    await expect(setPhotoMode(kitchen, est, "toujours")).rejects.toThrow(PermissionDeniedError);
    await expect(setPhotoMode(A.ctx, est, "parfois")).rejects.toThrow(ClockError);
    await expect(setPhotoMode(A.ctx, est, "toujours")).rejects.toThrow(/motif/);
    await setPhotoMode(A.ctx, est, "toujours", undefined, "Fraude constatée le 10/12");
    expect(await kioskPhotoNeeded(kitchen, { ...ask, kind: "out" })).toBe(true);
    await expect(
      punch(kitchen, { establishmentId: est, employeeId: eve, kind: "out" }, later, undefined, null, {
        signature: PNG,
      }),
    ).rejects.toThrow("Photo obligatoire pour pointer dans cet établissement.");
    const r2 = await punch(kitchen, { establishmentId: est, employeeId: eve, kind: "out" }, later, undefined, JPEG, {
      signature: PNG,
    });
    expect(r2).toMatchObject({ kind: "out", photo: true, signature: true });
    // « Jamais » : la signature suffit.
    await setPhotoMode(A.ctx, est, "jamais");
    expect(await getPhotoMode(kitchen, est)).toBe("jamais");
    expect(await kioskPhotoNeeded(kitchen, ask)).toBe(false);
    await expect(
      punch(B.ctx, { establishmentId: est, employeeId: eve, kind: "in" }, at, undefined, JPEG, { signature: PNG }),
    ).rejects.toThrow();
    await expect(setPhotoMode(B.ctx, est, "toujours", undefined, "Fraude constatée le 10/12")).rejects.toThrow();
    const [audit] = await db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, "clock.photo_mode"))
      .limit(1);
    expect(audit).toBeTruthy();
    await setPhotoMode(A.ctx, est, "hasard");
  });

  it("signature : PNG seulement, 60 Ko au plus, visible du responsable seulement", async () => {
    expect(() => punchSignature(JPEG)).toThrow(ClockError);
    expect(() => punchSignature(new Uint8Array(61 * 1024).fill(1))).toThrow(/60 Ko/);
    const [ev] = await db.select().from(schema.clockEvents).where(eq(schema.clockEvents.employeeId, ana));
    const sig = await clockEventSignature(A.ctx, ev!.id);
    expect(sig?.mime).toBe("image/png");
    await expect(clockEventSignature(as("cuisine"), ev!.id)).rejects.toThrow(PermissionDeniedError);
    expect(await clockEventSignature(B.ctx, ev!.id)).toBeNull();
  });

  it("départ : repas déclaré, heures réelles proposées avec la pause prévue", async () => {
    await punch(as("cuisine"), { establishmentId: est, employeeId: ana, kind: "out" }, t("22:03"), undefined, null, {
      mealTaken: true,
      signature: PNG,
    });
    await punch(as("cuisine"), { establishmentId: est, employeeId: cyd, kind: "in" }, t("10:02"), undefined, null, {
      signature: PNG,
    });
    await punch(as("cuisine"), { establishmentId: est, employeeId: cyd, kind: "out" }, t("15:01"), undefined, null, {
      signature: PNG,
    });
    await punch(as("cuisine"), { establishmentId: est, employeeId: cyd, kind: "in" }, t("18:20"), undefined, null, {
      signature: PNG,
    });
    await punch(as("cuisine"), { establishmentId: est, employeeId: cyd, kind: "out" }, t("23:00"), undefined, null, {
      signature: PNG,
    });
    const b = await emargementDay(A.ctx, est, DAY, t("23:30"));
    const row = (id: string) => b.rows.filter((r) => r.employee.id === id);
    const [a] = row(ana);
    expect(a).toMatchObject({
      status: "a_traiter",
      mealTaken: true,
      real: { start: "11:12", end: "22:03", breakMinutes: 30, breakClocked: false, source: "pointage" },
      duration: 621,
    });
    expect(a!.clocked.in).toMatchObject({ time: "11:12", offPlan: true, photo: true, signature: true });
    expect(a!.clocked.out).toMatchObject({ time: "22:03", offPlan: false, photo: false });
    const [bobRow] = row(bob);
    expect(bobRow).toMatchObject({ status: "a_traiter", real: null, clocked: { in: null, out: null } });
    const c = row(cyd);
    expect(c.map((r) => r.real && `${r.real.start}-${r.real.end}`)).toEqual(["10:02-15:01", "18:20-23:00"]);
    expect(b.rows.some((r) => r.employee.id === dan)).toBe(false);
    expect(b.toProcess).toBe(4);
    await expect(emargementDay(as("chef"), est, DAY)).rejects.toThrow(PermissionDeniedError);
  });

  it("tour 32 : pointage fait par erreur sans shift, puis annulé, n'est plus « Sans shift » en rouge", async () => {
    const jour = "2026-11-20";
    const e = await addManualEvent(
      A.ctx,
      { employeeId: dan, establishmentId: est, day: jour, time: "10:00", kind: "in", reason: "Essai de la borne" },
      t("23:30"),
    );
    const vu = async () => (await emargementDay(A.ctx, est, jour, t("23:30"))).rows.map((r) => r.status);
    expect(await vu()).toEqual(["sans_shift"]);
    await cancelEvent(A.ctx, e.id, "Pointé par erreur", t("23:30"));
    expect(await vu()).toEqual(["annule"]);
  });

  it("validation en lot : heures réelles et « pas venu » passent dans le planning et la paie", async () => {
    const b = await emargementDay(A.ctx, est, DAY, t("23:30"));
    const a = b.rows.find((r) => r.employee.id === ana)!,
      bb = b.rows.find((r) => r.employee.id === bob)!;
    await expect(validateEmargement(as("rh"), [])).rejects.toThrow(EmargementError);
    const r = await validateEmargement(A.ctx, [
      { shiftId: a.shiftId!, actualStart: "11:12", actualEnd: "22:03", actualBreakMinutes: 30, meals: 1 },
      { shiftId: bb.shiftId!, noShow: true },
      { shiftId: a.shiftId!, actualStart: "22:00", actualEnd: "22:00" },
    ]);
    expect(r.validated).toBe(2);
    // Tour 10 : le refus nomme le salarié et le jour, et la page sait quelle ligne garder cochée.
    expect(r.errors).toEqual([expect.stringMatching(/^Ana .+, \d\d\/\d\d : \S/)]);
    expect(r.failed).toEqual([a.shiftId]);
    const illisible = await validateEmargement(A.ctx, [{ shiftId: a.shiftId!, actualStart: "25:99", actualEnd: "x" }]);
    expect(illisible.errors.join()).toMatch(/Heure au format HH:MM/);
    expect(illisible.errors.join()).not.toMatch(/[{\[]/);
    // C13-055 : responsable d'un autre établissement du groupe, refusé sans apprendre le nom du salarié ni le jour.
    const ailleurs: AccessContext = { ...A.ctx, role: "manager", establishmentIds: [autre] };
    const refus = await validateEmargement(ailleurs, [{ shiftId: a.shiftId!, noShow: true }]);
    expect(refus).toMatchObject({ validated: 0, failed: [a.shiftId] });
    expect(refus.errors.join()).not.toMatch(/Ana|Exemple|24\/11/i);
    const after = await emargementDay(A.ctx, est, DAY, t("23:30"));
    expect(after.rows.find((x) => x.employee.id === ana)).toMatchObject({
      status: "valide",
      real: { source: "valide", start: "11:12" },
      meals: 1,
    });
    expect(after.rows.find((x) => x.employee.id === bob)).toMatchObject({ status: "absent_valide", noShow: true });
    const pay = await payrollMonth(A.ctx, est, "2026-11");
    expect(pay.rows.find((x) => x.employee.id === ana)).toMatchObject({
      workedMin: 621,
      meals: 1,
      days: { validated: 1 },
    });
    expect(pay.rows.find((x) => x.employee.id === bob)?.noShows).toBe(1);
    await expect(validateEmargement(as("chef"), [{ shiftId: a.shiftId! }])).rejects.toThrow(PermissionDeniedError);
    await expect(reopenEmargement(A.ctx, a.shiftId!, "")).rejects.toThrow(/Motif obligatoire/);
    await reopenEmargement(A.ctx, a.shiftId!, "Heure d'arrivée à revoir");
    expect((await emargementDay(A.ctx, est, DAY, t("23:30"))).rows.find((x) => x.employee.id === ana)!.status).toBe(
      "a_traiter",
    );
  });

  it("AP-103 à AP-106 : grande coupure, repas prévus, pointage changé après validation, deux responsables", async () => {
    const JOUR = "2026-11-26";
    const shift = await createShift(A.ctx, {
      establishmentId: est,
      employeeId: ana,
      team: "Salle",
      date: JOUR,
      startTime: "10:00",
      endTime: "23:00",
      breakMinutes: 30,
      meals: 2,
    });
    const pointe = (kind: "in" | "out", time: string) =>
      addManualEvent(A.ctx, { employeeId: ana, kind, day: JOUR, time, reason: "Borne en panne" });
    await pointe("in", "10:00");
    await pointe("out", "14:30");
    await pointe("in", "19:00");
    const depart = await pointe("out", "23:00");
    const ligne = async () => (await emargementDay(A.ctx, est, JOUR)).rows.find((r) => r.shiftId === shift.id)!;
    // 4 h 30 de coupure : proposées en entier (avant : 4 h, donc 30 min payées en trop).
    expect((await ligne()).real).toMatchObject({ breakMinutes: 270, breakClocked: true });
    expect((await ligne()).duration).toBe(510);
    expect(await validatedHoursNotice(A.ctx, depart)).toBe("");
    expect((await applyToPlanning(A.ctx, est, JOUR)).applied).toBe(1);
    expect(await ligne()).toMatchObject({ status: "valide", meals: 2, real: { breakMinutes: 270 } });

    // Pointage annulé après la validation : les heures ne bougent pas, et c'est dit.
    const annule = await cancelEvent(A.ctx, depart.id, "Départ à revoir");
    expect(await validatedHoursNotice(A.ctx, annule)).toMatch(/déjà validées.*rouvrez le shift/);

    // Rouvert pour corriger : les repas prévus restent.
    await reopenEmargement(A.ctx, shift.id, "Départ à revoir");
    expect(await ligne()).toMatchObject({ meals: 2 });

    // Deux responsables au même moment : le second n'efface pas les heures du premier.
    const r = await Promise.allSettled([
      validateShift(A.ctx, shift.id, { actualStart: "10:00", actualEnd: "22:00", meals: 2 }),
      validateShift(A.ctx, shift.id, { actualStart: "10:00", actualEnd: "23:30", meals: 2 }),
    ]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  });

  it("tour 36 : départ du midi oublié, le midi ne prend ni l'arrivée ni le départ du soir", async () => {
    const JOUR = "2026-11-27";
    const [midi, soir] = [
      await createShift(A.ctx, {
        establishmentId: est,
        employeeId: cyd,
        date: JOUR,
        startTime: "10:00",
        endTime: "15:00",
      }),
      await createShift(A.ctx, {
        establishmentId: est,
        employeeId: cyd,
        date: JOUR,
        startTime: "18:00",
        endTime: "23:00",
      }),
    ];
    for (const [kind, time] of [
      ["in", "10:00"],
      ["break_start", "12:00"],
      ["break_end", "12:20"],
      ["in", "18:00"],
      ["out", "23:00"],
    ] as const)
      await addManualEvent(A.ctx, { employeeId: cyd, kind, day: JOUR, time, reason: "Borne en panne" });
    const { rows } = await emargementDay(A.ctx, est, JOUR, new Date(`${JOUR}T23:30:00+01:00`));
    const of = (id: string) => rows.find((r) => r.shiftId === id)!;
    // Le soir même : le midi n'est plus « En cours », son départ est à compléter.
    expect(of(midi!.id).status).toBe("a_traiter");
    expect(of(midi!.id).clocked).toMatchObject({ in: { time: "10:00" }, out: null, open: true });
    expect(of(midi!.id).punches.map((x) => x.time)).toEqual(["10:00", "12:00", "12:20"]);
    expect(of(soir!.id).clocked).toMatchObject({ in: { time: "18:00" }, out: { time: "23:00" }, open: false });
  });

  it("tour 36 : midi plus court que le soir, chaque service garde ses pointages le soir même et la nuit", async () => {
    const JOUR = "2026-11-25";
    const shift = (startTime: string, endTime: string) =>
      createShift(A.ctx, { establishmentId: est, employeeId: cyd, date: JOUR, startTime, endTime });
    const [midi, soir] = [await shift("10:00", "14:00"), await shift("18:00", "23:00")];
    for (const [kind, time] of [
      ["in", "10:00"],
      ["in", "18:00"],
      ["out", "23:00"],
    ] as const)
      await addManualEvent(A.ctx, { employeeId: cyd, kind, day: JOUR, time, reason: "Borne en panne" });
    for (const now of [`${JOUR}T23:30:00+01:00`, "2026-11-26T01:00:00+01:00", "2026-11-26T09:00:00+01:00"]) {
      const { rows } = await emargementDay(A.ctx, est, JOUR, new Date(now));
      const times = (id: string) => rows.find((r) => r.shiftId === id)!.punches.map((x) => x.time);
      expect([times(midi.id), times(soir.id)]).toEqual([["10:00"], ["18:00", "23:00"]]);
    }
  });

  it("tour 36 : deux arrivées de suite sur un seul service, la personne est toujours au travail", async () => {
    const JOUR = "2026-11-19";
    const s = await createShift(A.ctx, {
      establishmentId: est,
      employeeId: cyd,
      date: JOUR,
      startTime: "10:00",
      endTime: "18:00",
    });
    for (const time of ["10:00", "10:06"])
      await addManualEvent(A.ctx, { employeeId: cyd, kind: "in", day: JOUR, time, reason: "Borne en panne" });
    const { rows } = await emargementDay(A.ctx, est, JOUR, new Date(`${JOUR}T14:00:00+01:00`));
    expect(rows.find((r) => r.shiftId === s.id)!.status).toBe("en_cours");
  });

  it("fin de pause oubliée : la journée attend le responsable, puis repart une fois l'heure ajoutée (tours 130 à 132)", async () => {
    const JOUR = "2026-11-18";
    const shift = await createShift(A.ctx, {
      establishmentId: est,
      employeeId: ana,
      team: "Salle",
      date: JOUR,
      startTime: "10:00",
      endTime: "18:00",
      breakMinutes: 30,
    });
    const pointe = (kind: "in" | "break_start" | "break_end" | "out", time: string) =>
      addManualEvent(A.ctx, { employeeId: ana, kind, day: JOUR, time, reason: "Borne en panne" });
    await pointe("in", "10:00");
    await pointe("break_start", "14:00");
    await pointe("out", "18:00");
    const ligne = async () => (await emargementDay(A.ctx, est, JOUR)).rows.find((r) => r.shiftId === shift.id)!;
    expect((await ligne()).real).toMatchObject({ breakMinutes: 240, breakUnended: true });
    const refus = await applyToPlanning(A.ctx, est, JOUR);
    expect(refus.applied).toBe(0);
    expect(refus.skipped.join()).toContain("Fin de pause non pointée (pause commencée à 14:00)");
    // Le responsable ajoute la reprise, même après le départ : la journée est complète et juste.
    await pointe("break_end", "14:30");
    expect((await ligne()).real).toMatchObject({ breakMinutes: 30 });
    expect((await ligne()).real).not.toHaveProperty("breakUnended");
    expect((await applyToPlanning(A.ctx, est, JOUR)).applied).toBe(1);
    expect(await ligne()).toMatchObject({ status: "valide", duration: 450 });
  });

  it("AP-107 : les pointages hors ligne d'une journée acceptés d'un coup, une seule fois, dans son établissement", async () => {
    const JOUR = "2026-11-27";
    const hors = (employeeId: string, kind: "in" | "out", hhmm: string, day = JOUR, establishmentId = est) => ({
      organizationId: A.ctx.organizationId,
      establishmentId,
      employeeId,
      kind,
      day,
      at: new Date(`${day}T${hhmm}:00+01:00`),
      source: "hors_ligne",
      status: "a_valider",
      createdBy: A.ctx.userId,
    });
    await db
      .insert(schema.clockEvents)
      .values([
        hors(ana, "in", "10:00"),
        hors(ana, "out", "15:00"),
        hors(bob, "in", "11:00"),
        hors(ana, "in", "10:00", "2026-11-28"),
        hors(ana, "in", "18:00", JOUR, autre),
      ]);
    await expect(approveDay(B.ctx, est, JOUR)).rejects.toThrow();
    // AP-109 : les journées à regarder, de la plus ancienne à la plus récente, sans celles d'un mois clos.
    await expect(pendingPunchDays(B.ctx, est)).rejects.toThrow();
    await expect(pendingPunchDays(as("viewer"), est)).rejects.toThrow(PermissionDeniedError);
    expect(await pendingPunchDays(A.ctx, est)).toEqual([
      { day: JOUR, count: 3 },
      { day: "2026-11-28", count: 1 },
    ]);
    // AP-110 : la semaine montre l'attente au lieu d'une journée vide.
    const semaine = await weekBoard(A.ctx, est, "2026-11-23", db, new Date("2026-11-30T12:00:00Z"));
    expect(semaine.rows.find((r) => r.employee.id === bob)!.cells[4]).toMatchObject({
      day: JOUR,
      worked: 0,
      pending: 1,
    });
    // AP-111 : parti depuis, sans shift ce jour-là, il reste dans la liste pour corriger son pointage.
    await db.update(schema.employees).set({ archivedAt: new Date() }).where(eq(schema.employees.id, bob));
    expect((await dayBoard(A.ctx, est, JOUR)).employees.map((e) => e.id)).toContain(bob);
    expect((await dayBoard(A.ctx, est, "2026-11-28")).employees.map((e) => e.id)).not.toContain(bob);
    await db.update(schema.employees).set({ archivedAt: null }).where(eq(schema.employees.id, bob));
    await expect(approveDay(as("viewer"), est, JOUR)).rejects.toThrow(PermissionDeniedError);
    // Deux touchers en même temps : un seul compte.
    const r = await Promise.allSettled([approveDay(A.ctx, est, JOUR), approveDay(A.ctx, est, JOUR)]);
    expect(r.flatMap((x) => (x.status === "fulfilled" ? [x.value] : []))).toEqual([
      { approved: 3, leftAside: 0, alreadyValidated: [], employeeIds: expect.any(Array) },
    ]);
    const jour = await emargementDay(A.ctx, est, JOUR);
    expect(jour.pendingOffline).toBe(0);
    // Le lendemain et l'autre restaurant attendent toujours.
    const reste = await db.select().from(schema.clockEvents).where(eq(schema.clockEvents.status, "a_valider"));
    expect(reste.filter((e) => e.organizationId === A.ctx.organizationId)).toHaveLength(2);
  });

  it("arrivée gardée sans réseau en plus de celle de la borne : laissée à part, la journée garde ses heures (tour 155)", async () => {
    const jour = "2026-11-12";
    const pointage = (kind: "in" | "out", hhmm: string, sansReseau: boolean) => ({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      employeeId: ana,
      kind,
      day: jour,
      at: new Date(`${jour}T${hhmm}:00+01:00`),
      source: sansReseau ? ("hors_ligne" as const) : ("borne" as const),
      status: sansReseau ? ("a_valider" as const) : ("ok" as const),
      createdBy: A.ctx.userId,
    });
    await db
      .insert(schema.clockEvents)
      .values([pointage("in", "10:00", false), pointage("in", "10:12", true), pointage("out", "15:00", true)]);
    expect(await approveDay(A.ctx, est, jour)).toMatchObject({ approved: 1, leftAside: 1 });
    expect((await dayBoard(A.ctx, est, jour)).rows.find((r) => r.employee.id === ana)).toMatchObject({
      worked: 300,
      pending: 1,
    });
    await expect(approveDay(A.ctx, est, jour)).rejects.toThrow("en répètent d'autres");
  });

  it("départ oublié la veille : la borne laisse commencer le service du lendemain (appli Planning, tour 129)", async () => {
    const kitchen = as("cuisine");
    const veille = new Date("2026-12-14T18:30:00+01:00"),
      matin = new Date("2026-12-15T09:45:00+01:00");
    const carte = async (now: Date) => (await kioskBoard(kitchen, est, now)).cards.find((c) => c.employeeId === dan)!;
    const pointer = (now: Date) =>
      punch(kitchen, { establishmentId: est, employeeId: dan, kind: "in" }, now, undefined, JPEG, { signature: PNG });
    await pointer(veille);
    // Même nuit, 2 h : son service continue, pas d'arrivée proposée.
    expect(await carte(new Date("2026-12-15T02:00:00+01:00"))).toMatchObject({
      next: ["break_start", "out"],
      eve: false,
    });
    // Quinze heures après : seuls « pause » et « départ » étaient proposés.
    expect(await carte(matin)).toMatchObject({ next: ["break_start", "out", "in"], eve: true });
    await pointer(matin);
    expect(await carte(new Date("2026-12-15T10:30:00+01:00"))).toMatchObject({
      next: ["break_start", "out"],
      eve: false,
      clocked: { in: "09:45", out: null },
    });
  });
});
