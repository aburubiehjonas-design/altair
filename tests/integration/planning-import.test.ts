/** Tour 253 : un planning Excel ou d'un autre logiciel devient des shifts en brouillon, sans rien écraser. Données fictives. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { db, pool, schema } from "@/lib/db/pool";
import { makeTenant, resetTestDatabase } from "./helpers";
import { createCompany, createEstablishment } from "@/lib/services/account/structure";
import { createEmployee } from "@/lib/services/team/team";
import { createShift } from "@/lib/services/team/planning";
import { heuresAilleurs } from "@/lib/services/team/planning-strip-ailleurs";
import { setAbsence } from "@/lib/services/team/planning-absences";
import { undoCopiedShifts } from "@/lib/services/team/planning-rapide";
import { importPlanningFile, planningImportModel } from "@/lib/services/team/planning-import";
import { weekPlanningXlsx } from "@/lib/services/team/planning-impression";
import { readXlsxSheets } from "@/lib/imports/price-list";
import { lignesLaissees } from "@/lib/team/planning-import";
import { PermissionDeniedError } from "@/lib/auth/permissions";

let T: Awaited<ReturnType<typeof makeTenant>>;
let a: string, b: string, autre: string, ana: string;
const AUJOURDHUI = "2027-01-06";
const contrat = (startDate: string, endDate?: string) => ({
  kind: endDate ? "cdd" : "cdi",
  position: "Serveur",
  weeklyHours: "35",
  hourlyRateGross: "13",
  startDate,
  ...(endDate ? { endDate, cddReason: "accroissement" } : {}),
});

beforeAll(async () => {
  await resetTestDatabase();
  T = await makeTenant("Import planning");
  const co = await createCompany(T.ctx, { legalName: "Société" });
  const co2 = await createCompany(T.ctx, { legalName: "Autre société" });
  a = (await createEstablishment(T.ctx, { companyId: co.id, name: "Resto A" })).id;
  b = (await createEstablishment(T.ctx, { companyId: co.id, name: "Resto B" })).id;
  autre = (await createEstablishment(T.ctx, { companyId: co2.id, name: "Resto C" })).id;
  const cree = async (firstName: string, birthName: string, contract: object) =>
    (await createEmployee(T.ctx, { establishmentId: a, team: "Salle", firstName, birthName, contract } as never)).id;
  ana = await cree("Ana", "Fictive", contrat("2026-01-01"));
  await cree("Bob", "Essai", contrat("2026-06-01", "2027-01-12"));
  const pose = (establishmentId: string, date: string, startTime: string, endTime: string) =>
    createShift(T.ctx, { establishmentId, employeeId: ana, team: "Salle", date, startTime, endTime, breakMinutes: 0 });
  await pose(a, "2027-01-11", "10:00", "15:00");
  await pose(b, "2027-01-13", "18:00", "23:00");
  await setAbsence(T.ctx, { employeeId: ana, date: "2027-01-14", kind: "conge_paye" } as never);
});
afterAll(async () => {
  await pool.end();
});

const GRILLE = `Salarié;Lundi;Mardi;Mercredi;Jeudi;Vendredi
Ana FICTIVE;10h-15h / 18h-23h;9h-17h pause 30;18h-22h;10h-15h;CP
Bob;R;18h-2h;10h-15h;;?
Zoé Inconnue;10h-15h;;;;
`;
const envoi = (over: object = {}) => ({
  establishmentId: a,
  week: "2027-01-11",
  fileName: "planning.csv",
  bytes: new TextEncoder().encode(GRILLE),
  dryRun: true,
  ...over,
});
const compte = async () => (await db.select().from(schema.shifts).where(eq(schema.shifts.establishmentId, a))).length;

it("aperçu : rien n'est enregistré, et chaque horaire laissé de côté dit pourquoi", async () => {
  const r = await importPlanningFile(T.ctx, envoi(), db, AUJOURDHUI);
  expect(await compte()).toBe(1);
  expect(r.ids).toBeNull();
  expect(r.prets.map((p) => [p.nom, p.shifts.map((s) => `${s.date} ${s.start}-${s.end}/${s.breakMinutes}`)])).toEqual([
    ["Ana Fictive", ["2027-01-11 18:00-23:00/0", "2027-01-12 09:00-17:00/30"]],
    ["Bob Essai", ["2027-01-12 18:00-02:00/0"]],
  ]);
  expect(lignesLaissees(r.laisses)).toEqual([
    "Pas de fiche salarié dans ce restaurant : Zoé Inconnue (lun. 11/01).",
    "Après la fin du contrat : Bob Essai (mer. 13/01).",
    "Repos ou absence déjà au planning : Ana Fictive (jeu. 14/01).",
    "Déjà au planning : Ana Fictive (lun. 11/01).",
    "Prévu dans un autre restaurant à ces heures : Ana Fictive (mer. 13/01).",
  ]);
  expect(r.absences).toEqual([{ nom: "Ana FICTIVE", date: "2027-01-15", texte: "CP" }]);
});

it("import : les shifts de l'aperçu, en brouillon ; refait, il n'ajoute rien ; annulé, il ne retire que les siens", async () => {
  await expect(importPlanningFile(T.ctx, envoi({ dryRun: false, attendus: 9 }), db, AUJOURDHUI)).rejects.toThrow(
    /a changé depuis l'aperçu/,
  );
  const r = await importPlanningFile(T.ctx, envoi({ dryRun: false, attendus: 3 }), db, AUJOURDHUI);
  expect(r.ids).toHaveLength(3);
  expect(await compte()).toBe(4);
  const [s] = await db
    .select()
    .from(schema.shifts)
    .where(
      and(
        eq(schema.shifts.establishmentId, a),
        eq(schema.shifts.date, "2027-01-12"),
        eq(schema.shifts.employeeId, ana),
      ),
    );
  expect(s).toMatchObject({ team: "Salle", breakMinutes: 30, updatedAt: null, validatedAt: null });
  const [trace] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "planning.import"));
  expect(trace!.after).toMatchObject({ crees: 3, semaines: ["2027-01-11"] });
  await expect(importPlanningFile(T.ctx, envoi({ dryRun: false }), db, AUJOURDHUI)).rejects.toThrow(/Aucun shift/);
  expect(await undoCopiedShifts(T.ctx, r.ids!)).toEqual({ retires: 3, gardes: 0 });
  expect(await compte()).toBe(1);
});

it("dates du fichier : le mois en cours passe, avant non, une année mal tapée non plus", async () => {
  const liste = `Salarié;Date;Début;Fin\nBob Essai;31/12/2026;10:00;15:00\nBob Essai;02/01/2027;10:00;15:00\nAna Fictive;04/01/2072;10:00;15:00\n`;
  const r = await importPlanningFile(T.ctx, envoi({ bytes: new TextEncoder().encode(liste) }), db, AUJOURDHUI);
  expect(r.total).toBe(1);
  expect(r.laisses.map((x) => x.raison)).toEqual(["passe", "loin"]);
});

it("tableau à remplir : les noms de l'équipe et les dates se relisent tels quels", async () => {
  const m = await planningImportModel(T.ctx, a, "2027-01-13");
  expect(m.head.slice(0, 2)).toEqual(["Salarié", "Lundi 11/01/2027"]);
  expect(m.rows.map((r) => r[0])).toEqual(["Ana Fictive", "Bob Essai"]);
  m.rows[1]![1] = "10h-15h";
  const bytes = new TextEncoder().encode([m.head, ...m.rows].map((r) => r.join(";")).join("\n"));
  const r = await importPlanningFile(T.ctx, envoi({ week: "2027-03-01", bytes }), db, AUJOURDHUI);
  expect(r.prets).toMatchObject([{ nom: "Bob Essai", shifts: [{ date: "2027-01-11" }] }]);
});

it("la semaine sortie en Excel se relit dans une autre : mêmes horaires, mêmes pauses (tour 254)", async () => {
  await importPlanningFile(T.ctx, envoi({ dryRun: false }), db, AUJOURDHUI);
  const x = await weekPlanningXlsx(T.ctx, a, "2027-01-11");
  expect(x.fileName).toBe("planning-2027-01-11.xlsx");
  const rows = readXlsxSheets(x.bytes, { typed: true })[0]!.rows;
  expect(rows[0]!.slice(0, 3)).toEqual(["Équipe", "Salarié", "lun. 11/01/2027"]);
  expect(rows.find((l) => l[1] === "Ana Fictive")!.slice(0, 4)).toEqual([
    "Salle",
    "Ana Fictive",
    "10:00-15:00 / 18:00-23:00",
    "09:00-17:00 (p.30)",
  ]);
  const r = await importPlanningFile(T.ctx, envoi({ fileName: x.fileName, bytes: x.bytes }), db, AUJOURDHUI);
  expect(r.total).toBe(0);
  expect(r.illisibles).toEqual([]);
  expect(r.laisses.map((l) => `${l.nom} ${l.raison}`).sort()).toEqual([
    "Ana Fictive deja",
    "Ana Fictive deja",
    "Ana Fictive deja",
    "Bob Essai deja",
  ]);
});

it("droits : gérer le planning, et seulement ses restaurants", async () => {
  const lecture = { ...T.ctx, role: "viewer", permissions: new Set(["team.view"]) } as unknown as typeof T.ctx;
  await expect(importPlanningFile(lecture, envoi(), db, AUJOURDHUI)).rejects.toThrow(PermissionDeniedError);
  await expect(planningImportModel(lecture, a, "2027-01-11")).rejects.toThrow(PermissionDeniedError);
  const limite = { ...T.ctx, establishmentIds: [b] } as typeof T.ctx;
  await expect(importPlanningFile(limite, envoi(), db, AUJOURDHUI)).rejects.toThrow();
});

it("heures majorées du budget : un shift resté dans une autre société ne compte pas, comme à la paie", async () => {
  await db.insert(schema.shifts).values({
    organizationId: T.ctx.organizationId,
    establishmentId: autre,
    employeeId: ana,
    team: "Salle",
    date: "2027-01-12",
    startTime: "08:00",
    endTime: "09:00",
    breakMinutes: 0,
    createdBy: T.ctx.userId,
  });
  const h = await heuresAilleurs(T.ctx, a, "2027-01-11", [ana], null, db);
  expect(h.map((x) => x.date)).toEqual(["2027-01-13"]);
});
