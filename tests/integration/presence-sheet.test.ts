/** v0.333 : RH › Feuille de présence (mois, semaine, jour) et son PDF pour un contrôle URSSAF. Données fictives. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { deflateSync } from "node:zlib";
import { PDFDocument } from "pdf-lib";
import { sql } from "drizzle-orm";
import { db, pool, type DB } from "@/lib/db/pool";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { setAbsence } from "@/lib/services/team/planning-absences";
import { moveEmployee } from "@/lib/services/team/employee-move";
import { punch } from "@/lib/services/team/clock";
import { acceptInvite } from "@/lib/services/team/employee-invitations";
import { grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { loadAccessContext } from "@/lib/services/core/access";
import { sendForSignature, weekSignatures } from "@/lib/services/team/planning-signatures";
import { signMyPeriod } from "@/lib/services/team/planning-signatures-salarie";
import {
  dayProof,
  presenceBounds,
  presenceMonths,
  presencePeriodLabel,
  presenceSheet,
  presenceSheetPdf,
  shiftAnchor,
} from "@/lib/services/team/presence-sheet";
import { PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { makeTenant, resetTestDatabase } from "./helpers";
import { testJpeg } from "../fixtures/png";

/** Vraie image PNG 120 × 40 (trait noir), comme une signature tracée. */
function png(): Buffer {
  const w = 120,
    h = 40;
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b: Buffer) => {
    let c = 0xffffffff;
    for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 0;
  const raw = Buffer.alloc((w + 1) * h, 255);
  for (let y = 0; y < h; y++) {
    raw[y * (w + 1)] = 0;
    for (let x = 10; x < 110; x++)
      if (Math.abs(y - 20 - Math.round(8 * Math.sin(x / 9))) < 2) raw[y * (w + 1) + 1 + x] = 0;
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
const JPEG = testJpeg();
const at = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+01:00`);
const NOW = at("2026-11-20", "12:00");

let A: Awaited<ReturnType<typeof makeTenant>>, B: Awaited<ReturnType<typeof makeTenant>>;
let est: string, ana: string, bob: string, anaCtx: AccessContext;
const as = (role: AccessContext["role"]): AccessContext => ({ ...A.ctx, role });

beforeAll(async () => {
  await resetTestDatabase();
  A = await makeTenant("Presence");
  B = await makeTenant("Voisin");
  const co = await createCompany(A.ctx, { legalName: "Presence SAS" });
  est = (await createEstablishment(A.ctx, { companyId: co.id, name: "Presence Paris" })).id;
  const contract = {
    kind: "cdi",
    startDate: "2026-10-05",
    position: "Serveur",
    weeklyHours: "35",
    hourlyRateGross: "13",
  } as const;
  ana = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Salle",
      firstName: "Ana",
      birthName: "Exemple",
      email: "ana@exemple.test",
      contract,
    })
  ).id;
  bob = (
    await createEmployee(A.ctx, {
      establishmentId: est,
      team: "Cuisine",
      firstName: "Bob",
      birthName: "Fictif",
      contract: { ...contract, position: "Commis" },
    })
  ).id;
  const g = await grantEmployeeAccess(A.ctx, ana);
  anaCtx = (await loadAccessContext(
    (await acceptInvite(g.token!, "MotDePasse-Ana-1", { ip: null, userAgent: null })).userId,
    A.org.id,
  ))!;
  // Semaine du lundi 2 novembre 2026 (dates passées : la borne efface photos et signatures de plus de 31 jours).
  await createShift(A.ctx, {
    establishmentId: est,
    employeeId: ana,
    date: "2026-11-03",
    startTime: "11:00",
    endTime: "15:00",
  });
  await createShift(A.ctx, {
    establishmentId: est,
    employeeId: bob,
    date: "2026-11-03",
    startTime: "18:00",
    endTime: "23:00",
    breakMinutes: 30,
  });
  await createShift(A.ctx, {
    establishmentId: est,
    employeeId: ana,
    date: "2026-11-26",
    startTime: "11:00",
    endTime: "15:00",
  });
  await setAbsence(A.ctx, { employeeId: bob, date: "2026-11-04", kind: "maladie" });
  // Ana pointe sur la borne avec photo et signature.
  const kiosk = as("cuisine");
  await punch(
    kiosk,
    { establishmentId: est, employeeId: ana, kind: "in" },
    at("2026-11-03", "10:58"),
    undefined,
    JPEG,
    { signature: png() },
  );
  await punch(
    kiosk,
    { establishmentId: est, employeeId: ana, kind: "out" },
    at("2026-11-03", "15:04"),
    undefined,
    JPEG,
    { signature: png() },
  );
  // Ana signe sa semaine.
  await sendForSignature(A.ctx, est, "semaine", "2026-11-02", [ana]);
  await signMyPeriod(anaCtx, "semaine", "2026-11-02", `data:image/png;base64,${png().toString("base64")}`, {});
});
afterAll(async () => {
  await pool.end();
});

describe("Feuille de présence", () => {
  it("bornes, navigation, libellés et classement de la preuve", () => {
    expect(presenceBounds("mois", "2027-02-14")).toEqual({ start: "2027-02-01", end: "2027-02-28" });
    expect(presenceBounds("semaine", "2026-11-05")).toEqual({ start: "2026-11-02", end: "2026-11-08" });
    expect(presenceBounds("jour", "2026-11-05")).toEqual({ start: "2026-11-05", end: "2026-11-05" });
    expect(shiftAnchor("mois", "2027-01-31", 1)).toBe("2027-02-01");
    expect(shiftAnchor("semaine", "2026-11-05", -1)).toBe("2026-10-26");
    expect(presencePeriodLabel("semaine", "2026-03-01", "2026-03-07")).toBe("semaine du 1er mars 2026 au 7 mars 2026");
    const base = {
      planned: 1,
      absences: [],
      punches: [],
      pending: 0,
      validated: false,
      noShow: false,
      date: "2026-11-03",
      today: "2026-11-20",
    };
    expect(dayProof(base)).toBe("manquant");
    expect(dayProof({ ...base, today: "2026-11-02" })).toBe("a_venir");
    expect(
      dayProof({
        ...base,
        punches: [{ id: "x", kind: "in", time: "10:00", source: "borne", photo: true, signature: true }],
      }),
    ).toBe("emarge");
    expect(
      dayProof({
        ...base,
        punches: [{ id: "x", kind: "in", time: "10:00", source: "telephone", photo: false, signature: false }],
      }),
    ).toBe("pointe");
    // C02-192 : arrivé après avoir été noté « pas venu ».
    expect(
      dayProof({
        ...base,
        noShow: true,
        validated: true,
        punches: [{ id: "x", kind: "in", time: "10:40", source: "borne", photo: true, signature: true }],
      }),
    ).toBe("a_trancher");
    expect(dayProof({ ...base, planned: 0, absences: ["maladie"] })).toBe("absence");
    // C02-116 : un repos ou un férié chômé n'est pas écrit « Absence » sur la feuille.
    expect(dayProof({ ...base, planned: 0, absences: ["repos_hebdo"] })).toBe("repos");
    expect(dayProof({ ...base, planned: 0, absences: ["ferie"] })).toBe("repos");
    expect(dayProof({ ...base, planned: 0, absences: ["repos_hebdo", "maladie"] })).toBe("absence");
    expect(dayProof({ ...base, pending: 1 })).toBe("a_valider");
    expect(dayProof({ ...base, pending: 1, validated: true })).toBe("valide");
  });

  it("mois : prévu, réalisé, preuves, absences et signature du planning", async () => {
    const s = await presenceSheet(A.ctx, est, "mois", "2026-11-10", NOW);
    expect(s.dates).toHaveLength(30);
    expect(s.canSeeProof).toBe(true);
    const a = s.rows.find((r) => r.employee.id === ana)!,
      b = s.rows.find((r) => r.employee.id === bob)!;
    const aDay = a.days.find((d) => d.date === "2026-11-03")!;
    expect(aDay).toMatchObject({
      proof: "emarge",
      arrival: { time: "10:58", photo: true, signature: true },
      departure: { time: "15:04" },
      plannedMin: 240,
      workedMin: 246,
    });
    expect(a.days.find((d) => d.date === "2026-11-26")!.proof).toBe("a_venir");
    expect(a).toMatchObject({ daysEmarged: 1, daysPresent: 1, daysMissing: 0, plannedMin: 480, workedMin: 246 });
    expect(a.signature.status).toBe("partiel"); // la semaine du 2 est signée, pas celle du 23
    expect(b.days.find((d) => d.date === "2026-11-03")!.proof).toBe("manquant");
    expect(b.days.find((d) => d.date === "2026-11-04")).toMatchObject({
      proof: "absence",
      absences: [{ kind: "maladie" }],
    });
    expect(b).toMatchObject({ daysMissing: 1, workedMin: 0, plannedMin: 270 });
    expect(b.signature.status).toBe("non_signe");
  });

  it("semaine signée avec l'image ; jour : un responsable sans droit pointeuse ne voit pas les preuves", async () => {
    const w = await presenceSheet(A.ctx, est, "semaine", "2026-11-05", NOW);
    expect(w.dates).toEqual([
      "2026-11-02",
      "2026-11-03",
      "2026-11-04",
      "2026-11-05",
      "2026-11-06",
      "2026-11-07",
      "2026-11-08",
    ]);
    const a = w.rows.find((r) => r.employee.id === ana)!;
    expect(a.signature).toMatchObject({ status: "signe" });
    expect(a.signature.png?.length).toBeGreaterThan(50);
    const chef = await presenceSheet(as("chef"), est, "jour", "2026-11-03", NOW);
    expect(chef.canSeeProof).toBe(false);
    expect(chef.rows).toHaveLength(2);
  });

  it("PDF : une page par salarié en vue mois, signatures intégrées ; droits et isolation", async () => {
    const pdf = await presenceSheetPdf(A.ctx, est, "mois", "2026-11-02", NOW);
    expect(pdf.fileName).toBe("feuille-de-presence-2026-11.pdf");
    expect((await PDFDocument.load(pdf.bytes)).getPageCount()).toBe(2);
    const week = await presenceSheetPdf(A.ctx, est, "semaine", "2026-11-02", NOW);
    expect((await PDFDocument.load(week.bytes)).getPageCount()).toBe(1);
    await expect(presenceSheet(as("staff"), est, "mois", "2026-11-02", NOW)).rejects.toThrow(PermissionDeniedError);
    await expect(presenceSheet(B.ctx, est, "mois", "2026-11-02", NOW)).rejects.toThrow();
  });

  it("dossier de contrôle : mêmes réponses que les feuilles mois par mois, sans les construire (C10-019)", async () => {
    // Octobre : pas venu, validé sans pointage, prévu sans rien, pointé à valider seulement, deux services dont un manqué.
    await db.execute(sql`INSERT INTO shifts (organization_id, establishment_id, employee_id, team, date, start_time, end_time, no_show, validated_at, created_by)
      SELECT ${A.ctx.organizationId}, ${est}, ${bob}, 'Cuisine', d::date, '09:00', '15:00', n, v::timestamptz, ${A.ctx.userId} FROM (VALUES
        ('2026-10-06', true, null), ('2026-10-07', false, '2026-10-08'), ('2026-10-08', false, null), ('2026-10-09', false, null),
        ('2026-10-10', true, null), ('2026-10-10', false, null)) AS t(d, n, v)`);
    await db.execute(sql`INSERT INTO clock_events (organization_id, establishment_id, employee_id, kind, at, day, source, status, created_by)
      VALUES (${A.ctx.organizationId}, ${est}, ${bob}, 'in', '2026-10-09T07:00:00Z', '2026-10-09', 'manuel', 'a_valider', ${A.ctx.userId}),
        (${A.ctx.organizationId}, ${est}, ${ana}, 'in', '2026-10-12T07:00:00Z', '2026-10-12', 'manuel', 'ok', ${A.ctx.userId})`);
    const mois = ["2026-09", "2026-10", "2026-11"];
    const attendu = new Map<string, unknown[]>();
    for (const month of mois)
      for (const r of (await presenceSheet(A.ctx, est, "mois", `${month}-01`, NOW)).rows)
        attendu.set(r.employee.id, [
          ...(attendu.get(r.employee.id) ?? []),
          {
            month,
            signature: r.signature.status,
            daysMissing: r.daysMissing,
            planned: r.plannedMin > 0 || r.days.some((d) => d.absences.length > 0),
          },
        ]);
    const obtenu = await presenceMonths(A.ctx, est, mois, NOW);
    expect(obtenu).toEqual(attendu);
    expect(obtenu.get(bob)).toMatchObject([
      { month: "2026-10", daysMissing: 2, planned: true },
      { month: "2026-11", daysMissing: 1, planned: true },
    ]);
    expect(obtenu.get(ana)?.[0]).toEqual({ month: "2026-10", signature: "aucun", daysMissing: 0, planned: false });
    // Pointé sans réseau, pas encore accepté : dit, sans heures ni « aucun pointage » (AP-101).
    const day = (await presenceSheet(A.ctx, est, "jour", "2026-10-09", NOW)).rows.find((r) => r.employee.id === bob)!;
    expect(day).toMatchObject({ daysMissing: 0, daysPresent: 0, workedMin: 0 });
    expect(day.days[0]).toMatchObject({
      proof: "a_valider",
      pending: [{ kind: "in", time: "09:00" }],
      punches: [],
      workedMin: null,
    });
    expect((await presenceSheetPdf(A.ctx, est, "jour", "2026-10-09", NOW)).employees).toBe(1);
    await expect(presenceMonths(as("staff"), est, mois, NOW)).rejects.toThrow(PermissionDeniedError);
    await expect(presenceMonths(B.ctx, est, mois, NOW)).rejects.toThrow();
  });

  it("C02-064 : coupure validée à moitié, sans pointage : les heures validées comptent, comme pour la paie", async () => {
    await db.execute(sql`INSERT INTO shifts (organization_id, establishment_id, employee_id, team, date, start_time, end_time, actual_start, actual_end, actual_break_minutes, validated_at, created_by)
      SELECT ${A.ctx.organizationId}, ${est}, ${bob}, 'Cuisine', '2026-11-10', s, e, a, z, p::int, v::timestamptz, ${A.ctx.userId} FROM (VALUES
        ('10:00', '14:00', '10:00', '14:30', '0', '2026-11-11'), ('18:00', '22:00', null, null, null, null)) AS t(s, e, a, z, p, v)`);
    const s = await presenceSheet(A.ctx, est, "jour", "2026-11-10", NOW);
    expect(s.rows.find((r) => r.employee.id === bob)!.days[0]).toMatchObject({
      workedMin: 270,
      validated: false,
      proof: "manquant",
    });
  });

  it("tour 37 : un départ du midi oublié est dit, au lieu de donner les seules heures du soir", async () => {
    const org = A.ctx.organizationId;
    await db.execute(sql`INSERT INTO shifts (organization_id, establishment_id, employee_id, team, date, start_time, end_time, created_by)
      SELECT ${org}, ${est}, ${bob}, 'Cuisine', d::date, s, e, ${A.ctx.userId} FROM (VALUES
        ('2026-11-12', '11:00', '15:00'), ('2026-11-12', '18:00', '23:00'), ('2026-11-13', '18:00', '23:00')) AS t(d, s, e)`);
    await db.execute(sql`INSERT INTO clock_events (organization_id, establishment_id, employee_id, kind, at, day, source, status, created_by)
      SELECT ${org}, ${est}, ${bob}, k, a::timestamptz, d::date, 'manuel', st, ${A.ctx.userId} FROM (VALUES
        ('in', '2026-11-12T10:00:00Z', '2026-11-12', 'ok'), ('in', '2026-11-12T17:00:00Z', '2026-11-12', 'ok'),
        ('out', '2026-11-12T22:00:00Z', '2026-11-12', 'ok'), ('in', '2026-11-13T17:00:00Z', '2026-11-13', 'ok'),
        ('out', '2026-11-13T22:00:00Z', '2026-11-13', 'a_valider')) AS t(k, a, d, st)`);
    const jour = async (d: string, now = NOW) =>
      (await presenceSheet(A.ctx, est, "jour", d, now)).rows.find((r) => r.employee.id === bob)!;
    expect(await jour("2026-11-12")).toMatchObject({
      daysIncomplete: 1,
      days: [{ workedMin: 300, incomplete: true, proof: "pointe" }],
    });
    // Le jour même, il reste du temps pour corriger ; un départ à accepter est déjà montré.
    expect((await jour("2026-11-12", at("2026-11-12", "23:30"))).daysIncomplete).toBe(0);
    expect((await jour("2026-11-13")).days[0]).toMatchObject({ incomplete: false, pending: [{ kind: "out" }] });
    expect((await presenceSheetPdf(A.ctx, est, "jour", "2026-11-12", NOW)).employees).toBeGreaterThan(0);
    // Heures validées par le responsable : plus rien à compléter.
    await db.execute(sql`UPDATE shifts SET validated_at = now(), actual_start = start_time, actual_end = end_time, actual_break_minutes = 0
      WHERE employee_id = ${bob} AND date = '2026-11-12'`);
    expect((await jour("2026-11-12")).days[0]).toMatchObject({ incomplete: false, workedMin: 540 });
  });

  it("C02-065 : semaine à cheval, un seul mois signé et rien de changé : pas « à re-signer »", async () => {
    const day = { establishmentId: est, employeeId: ana, startTime: "11:00", endTime: "15:00" };
    await createShift(A.ctx, { ...day, date: "2026-11-30" });
    const dec = await createShift(A.ctx, { ...day, date: "2026-12-01" });
    await sendForSignature(A.ctx, est, "mois", "2026-12-01", [ana]);
    await signMyPeriod(anaCtx, "mois", "2026-12-01", null, {});
    const state = async () => (await weekSignatures(A.ctx, est, "2026-11-30")).get(ana)!.status;
    expect(await state()).toBe("envoye");
    await db.execute(sql`UPDATE shifts SET end_time = '16:00' WHERE id = ${dec.id}`);
    expect(await state()).toBe("a_resigner");
  });

  it("C02-067 : après une mutation, les absences d'avant restent au restaurant quitté", async () => {
    const [here] = (await db.execute(sql`SELECT company_id FROM establishments WHERE id = ${est}`)).rows as {
      company_id: string;
    }[];
    const lyon = (await createEstablishment(A.ctx, { companyId: here!.company_id, name: "Presence Lyon" })).id;
    const row = { id: bob, userId: null, establishmentId: est };
    await setAbsence(A.ctx, { employeeId: bob, date: "2026-11-18", kind: "conge_paye" });
    const dossier = (id: string, dbx?: DB) => presenceMonths(A.ctx, id, ["2026-10", "2026-11"], NOW, dbx);
    const avant = await Promise.all([dossier(est), dossier(lyon)]);
    await db.transaction(async (tx) => {
      await tx.execute(sql`UPDATE employees SET establishment_id = ${lyon} WHERE id = ${bob}`);
      await moveEmployee(tx, A.ctx, row, lyon, "2026-11-16");
    });
    const days = async (id: string) =>
      (await presenceSheet(A.ctx, id, "mois", "2026-11-01", NOW)).rows
        .find((r) => r.employee.id === bob)
        ?.days.filter((d) => d.absences.length)
        .map((d) => d.date);
    expect(await days(est)).toEqual(["2026-11-04"]);
    expect(await days(lyon)).toEqual(["2026-11-18"]);
    expect((await dossier(lyon)).get(bob)).toHaveLength(1);
    // Le dossier gardé en mémoire avant la mutation est refait (C10-064), égal à un calcul neuf.
    const apres = await Promise.all([dossier(est), dossier(lyon)]);
    expect(apres).not.toEqual(avant);
    const neuf = Object.create(db) as DB;
    expect(apres).toEqual([await dossier(est, neuf), await dossier(lyon, neuf)]);
  });
});
