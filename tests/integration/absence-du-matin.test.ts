/**
 * Audit 360°, tour 17. Absence d'une demi-journée et retards (C02-075, 076), DPAE d'un salarié qui revient (C02-077, 078),
 * attestation d'acompte (C02-079). Données fictives uniquement.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, like } from "drizzle-orm";
import { PDFDocument } from "pdf-lib";
import { extractText, getDocumentProxy } from "../aides/texte-pdf";
import { db, pool, schema } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { advanceAttestationPdf } from "@/lib/services/team/advance-attestation";
import { attachDpaeReceipt, dpaeOverview } from "@/lib/services/team/dpae";
import { emargementDay, kioskBoard } from "@/lib/services/team/emargement";
import { latenessOfMonth } from "@/lib/services/team/lateness";
import { runMissedClockAlerts } from "@/lib/services/team/missed-clock";
import { createDeduction } from "@/lib/services/team/payroll-deductions";
import { createShift, updateShift } from "@/lib/services/team/planning";
import { setAbsence } from "@/lib/services/team/planning-absences";
import { validateShift } from "@/lib/services/team/planning-validation";
import { rhWatch } from "@/lib/services/team/rh-overview";
import { addContract, correctContract, recordDpae } from "@/lib/services/team/team-contrats";
import { createEmployee } from "@/lib/services/team/team";
import { addDays } from "@/lib/team/planning";
import { makeTenant, resetTestDatabase } from "./helpers";

let A: Awaited<ReturnType<typeof makeTenant>>;
let est: string, ana: string, bob: string;
const DAY = "2026-12-02";
const at = (hhmm: string, day = DAY) => new Date(`${day}T${hhmm}:00+01:00`);
const contrat = { position: "Commis", weeklyHours: "35", hourlyRateGross: "13" };
const hire = async (firstName: string, contract: Record<string, unknown> = {}) =>
  (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Cuisine",
      firstName,
      birthName: "Exemple",
      contract: { ...contrat, kind: "cdi", startDate: "2026-01-02", ...contract },
    } as Parameters<typeof createEmployee>[1])
  ).id;
const shift = (employeeId: string, date: string, startTime: string, endTime: string) =>
  createShift(A.ctx, { establishmentId: est, employeeId, date, startTime, endTime });
const punch = (employeeId: string, day: string, kind: "in" | "out", hhmm: string) =>
  db.insert(schema.clockEvents).values({
    organizationId: A.ctx.organizationId,
    establishmentId: est,
    employeeId,
    day,
    kind,
    at: at(hhmm, day),
    source: "borne",
    status: "ok",
    createdBy: A.ctx.userId,
  });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Matin");
  const co = await createCompany(A.ctx, { legalName: "Matin SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Matin Paris" })).id;
  ana = await hire("Ana");
  bob = await hire("Bob");
});
afterAll(async () => {
  await pool.end();
});

describe("absent le matin sur un service 10 h - 19 h (C02-075)", () => {
  it("ni rappel de pointage, ni retard à la borne ou dans l'Émargement avant 14 h ; le collègue attendu, si", async () => {
    await db.insert(schema.planningWeeks).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      weekStart: "2026-11-30",
      publishedAt: at("08:00"),
    });
    await punch(bob, "2026-12-01", "in", "10:00");
    await punch(bob, "2026-12-01", "out", "19:00");
    await shift(ana, DAY, "10:00", "19:00");
    await shift(bob, DAY, "10:00", "19:00");
    await setAbsence(A.ctx, { employeeId: ana, date: DAY, kind: "conge_paye", part: "matin" });
    const states = async (hhmm: string) => {
      const b = await kioskBoard(A.ctx, est, at(hhmm)),
        e = await emargementDay(A.ctx, est, DAY, at(hhmm));
      return [ana, bob].map((id) => [
        b.cards.find((c) => c.employeeId === id)!.status,
        e.rows.find((r) => r.employee.id === id)!.status,
      ]);
    };
    expect(await states("10:20")).toEqual([
      ["a_venir", "a_venir"],
      ["en_retard", "en_retard"],
    ]);
    expect((await runMissedClockAlerts(at("10:20"))).sent).toBe(1);
    const notes = await db.select().from(schema.notifications).where(eq(schema.notifications.kind, "oubli_pointage"));
    expect(notes.map((n) => `${n.title} ${n.body}`).join()).not.toContain("Ana");
    // Lue le lendemain, l'alerte ouvre encore la feuille du service (C16-302).
    expect(notes.map((n) => n.href)).toContain(`/pointeuse/emargement?e=${est}&d=${DAY}`);
    // L'après-midi, elle est attendue ; l'heure prévue reste affichée telle quelle.
    expect((await states("14:20"))[0]).toEqual(["en_retard", "en_retard"]);
    const card = (await kioskBoard(A.ctx, est, at("10:20"))).cards.find((c) => c.employeeId === ana)!;
    expect(card.planned[0]!.start.slice(0, 5)).toBe("10:00");
  });

  it("son arrivée à 14 h n'est pas quatre heures de retard ; absente l'après-midi, son retard du matin compte", async () => {
    await punch(ana, DAY, "in", "14:00");
    await punch(ana, DAY, "out", "19:00");
    const of = async (id: string) =>
      (await latenessOfMonth(A.ctx, est, "2026-12", { now: at("12:00", "2026-12-23") })).find((l) => l.id === id);
    expect(await of(ana)).toBeUndefined();
    await shift(ana, "2026-12-03", "10:00", "19:00");
    await setAbsence(A.ctx, { employeeId: ana, date: "2026-12-03", kind: "conge_paye", part: "apres_midi" });
    await punch(ana, "2026-12-03", "in", "10:30");
    await punch(ana, "2026-12-03", "out", "14:00");
    expect((await of(ana))!.late).toEqual([{ date: "2026-12-03", planned: "10:00", arrived: "10:30", minutes: 30 }]);
  });

  it("« Pas venu » puis arrêt maladie reçu : plus un shift manqué ; absence injustifiée : si (C02-076)", async () => {
    for (const date of ["2026-12-08", "2026-12-09"])
      await validateShift(A.ctx, (await shift(bob, date, "10:00", "14:00")).id, { noShow: true });
    const missed = async () =>
      (await latenessOfMonth(A.ctx, est, "2026-12", { now: at("12:00", "2026-12-23") })).find((l) => l.id === bob)
        ?.noShows;
    expect(await missed()).toEqual(["2026-12-08", "2026-12-09"]);
    await setAbsence(A.ctx, { employeeId: bob, date: "2026-12-08", kind: "maladie" });
    await setAbsence(A.ctx, { employeeId: bob, date: "2026-12-09", kind: "absence_injustifiee" });
    expect(await missed()).toEqual(["2026-12-09"]);
  });
});

describe("DPAE d'un salarié qui revient", () => {
  const today = "2026-12-23";
  it("CDD en cours, retour prévu après une coupure : alerte avant le retour, pas pour une suite sans coupure (C02-077)", async () => {
    const cdd = { kind: "cdd", startDate: "2026-06-01", endDate: "2026-12-28", cddReason: "accroissement" };
    const revient = await hire("Cyd", cdd),
      suite = await hire("Dan", cdd);
    await db.update(schema.employeeContracts).set({ dpaeStatus: "enregistree", dpaeDeclaredOn: "2026-05-30" });
    await addContract(A.ctx, revient, { ...contrat, kind: "cdi", startDate: "2027-01-11" });
    await addContract(A.ctx, suite, { ...contrat, kind: "cdi", startDate: "2026-12-29" });
    const keys = (await rhWatch(A.ctx, est, today)).items.map((i) => i.key);
    expect(keys.filter((k) => k.startsWith("dpae-"))).toEqual([`dpae-${revient}`]);
  });

  it("l'accusé de la première embauche n'apparaît pas sous la seconde (C02-078)", async () => {
    const eve = await hire("Eve", {
      kind: "cdd",
      startDate: "2026-06-01",
      endDate: "2026-08-31",
      cddReason: "accroissement",
    });
    const C = schema.employeeContracts;
    const [first] = await db.select().from(C).where(eq(C.employeeId, eve));
    const pdf = await PDFDocument.create();
    pdf.addPage();
    const old = await attachDpaeReceipt(A.ctx, first!.id, { fileName: "ar.pdf", bytes: await pdf.save() });
    await addContract(A.ctx, eve, { ...contrat, kind: "cdi", startDate: "2026-11-02" });
    const second = (await db.select().from(C).where(eq(C.employeeId, eve))).find((c) => c.id !== first!.id)!;
    expect((await dpaeOverview(A.ctx, first!.id)).receipt?.id).toBe(old.fileId);
    expect((await dpaeOverview(A.ctx, second.id)).receipt).toBeNull();
  });

  it("date d'embauche corrigée après la DPAE : la remarque le dit, sans changer le reste (C02-080)", async () => {
    const id = await hire("Fay", { startDate: "2026-12-14" });
    const C = schema.employeeContracts;
    const read = async () => (await db.select().from(C).where(eq(C.employeeId, id)))[0]!;
    const c = await read();
    await recordDpae(A.ctx, c.id, { status: "enregistree", declaredOn: "2026-12-10", reference: "AR-1", note: "Vu" });
    const values = { ...contrat, kind: "cdi" as const, reason: "faute de frappe" };
    await correctContract(A.ctx, c.id, { ...values, startDate: "2026-12-14", weeklyHours: "39" });
    expect((await read()).dpaeNote).toBe("Vu");
    await correctContract(A.ctx, c.id, { ...values, startDate: "2026-12-15" });
    const after = await read();
    expect(after).toMatchObject({ dpaeStatus: "enregistree", dpaeReference: "AR-1", startDate: "2026-12-15" });
    expect(after.dpaeNote).toBe(
      "Date d'embauche corrigée après la DPAE (du 14/12/2026 au 15/12/2026) : vérifiez la déclaration auprès de l'URSSAF. Vu",
    );
  });
});

it("attestation d'acompte : le motif écrit par la direction n'est pas attribué au salarié (C02-079)", async () => {
  const d = await createDeduction(A.ctx, {
    establishmentId: est,
    employeeId: ana,
    kind: "acompte",
    monthFrom: "2026-12",
    amount: "200",
    note: "Avance de fêtes",
    paidOn: addDays(DAY, 5),
  });
  const read = async () => {
    const { bytes } = await advanceAttestationPdf(A.ctx, d.id);
    return (await extractText(await getDocumentProxy(new Uint8Array(bytes)), { mergePages: true })).text;
  };
  const text = await read();
  expect(text).toContain("Motif : Avance de fêtes");
  expect(text).not.toContain("indiqué par le salarié");
  await db
    .update(schema.payrollDeductions)
    .set({ requestedByEmployee: true })
    .where(eq(schema.payrollDeductions.id, d.id));
  expect(await read()).toContain("Motif indiqué par le salarié : Avance de fêtes");
});

describe("service redonné après un oubli de pointage (C16-172)", () => {
  it("collègue, autre jour ou heure plus tardive : le rappel repart ; une note changée ne le relance pas", async () => {
    const day = "2026-12-16",
      next = "2026-12-17";
    const [cleo, milo] = [await hire("Cleo"), await hire("Milo")];
    await db.insert(schema.planningWeeks).values({
      organizationId: A.ctx.organizationId,
      establishmentId: est,
      weekStart: "2026-12-14",
      publishedAt: at("08:00", "2026-12-13"),
    });
    const sent = async (hhmm: string, d = day) => (await runMissedClockAlerts(at(hhmm, d))).sent;
    const base = { establishmentId: est, employeeId: cleo, date: day, startTime: "10:00", endTime: "19:00" };
    const { id } = await createShift(A.ctx, base);
    expect(await sent("10:20")).toBe(1);
    await updateShift(A.ctx, id, { ...base, note: "Terrasse" });
    expect(await sent("10:40")).toBe(0);

    await updateShift(A.ctx, id, { ...base, startTime: "12:00" });
    expect(await sent("12:05")).toBe(0);
    expect(await sent("12:20")).toBe(1);
    await updateShift(A.ctx, id, { ...base, startTime: "12:00", employeeId: milo });
    expect(await sent("12:40")).toBe(1);
    const [last] = await db
      .select({ title: schema.notifications.title })
      .from(schema.notifications)
      .where(like(schema.notifications.title, "%Milo %"));
    expect(last!.title).toMatch(/^Oubli de pointage/);
    await updateShift(A.ctx, id, { ...base, employeeId: milo, date: next });
    expect(await sent("10:20", next)).toBe(1);
  });
});
