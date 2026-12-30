/**
 * Importer un planning d'Excel ou d'un autre logiciel (tour 253) : un aperçu, puis des shifts en brouillon. Le fichier est relu
 * à l'enregistrement, avec les règles de « Dupliquer la semaine » : rien par-dessus un horaire, un repos ou un congé, rien après
 * la fin d'un contrat, rien dans un mois clos. Un congé écrit dans le fichier n'est pas posé : il touche les compteurs et la
 * paie, le responsable décide.
 */
import { and, asc, eq, gte, inArray, isNull, lte } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { allFor } from "@/lib/db/concurrency";
import { type FileShift, MAX_PLANNING_ROWS, parsePlanningFile, trouverSalarie } from "@/lib/imports/planning-file";
import { seulementRefus } from "@/lib/errors";
import { writeAudit } from "@/lib/services/core/audit";
import { unSeulGeste } from "@/lib/services/core/double-geste";
import { requireEstablishment } from "@/lib/services/core/scope";
import { expectedShift } from "@/lib/services/team/expected-shifts";
import { PlanningError, isoDate, todayParis } from "@/lib/services/team/planning-commun";
import { markChanged, openPeriod } from "@/lib/services/team/planning-shifts-commun";
import { contractEndedBefore } from "@/lib/team/hr";
import { DAY_LABELS, absenceCoversShift, addDays, mondayOf, span, weekDates } from "@/lib/team/planning";

export type LaisseRaison =
  "inconnu" | "plusieurs" | "passe" | "loin" | "clos" | "contrat" | "absence" | "deja" | "occupe" | "ailleurs";
export type ImportShift = Pick<FileShift, "date" | "start" | "end" | "breakMinutes">;
export type PlanningImport = {
  /** Shifts à créer (aperçu) ou créés, par salarié. */
  prets: { nom: string; shifts: ImportShift[] }[];
  total: number;
  semaines: string[];
  laisses: { raison: LaisseRaison; nom: string; date: string }[];
  absences: { nom: string; date: string | null; texte: string }[];
  illisibles: { ligne: string; nom: string; texte: string }[];
  /** Après l'enregistrement : les shifts créés, repris par « Annuler l'import ». */
  ids: string[] | null;
};

/** Minutes absolues : un service de nuit chevauche celui du lendemain matin. */
const plage = (x: { date: string; startTime: string; endTime: string }) => {
  const jour = Date.parse(`${x.date}T00:00:00Z`) / 60_000,
    { start, end } = span(x);
  return { start: jour + start, end: jour + end };
};

export async function importPlanningFile(
  ctx: AccessContext,
  input: {
    establishmentId: string;
    week: string;
    fileName: string;
    bytes: Uint8Array;
    dryRun: boolean;
    /** Nombre de shifts montrés par l'aperçu : s'il a changé depuis, rien n'est enregistré. */
    attendus?: number;
  },
  dbx: DB = defaultDb,
  today: string = todayParis(),
): Promise<PlanningImport> {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, input.establishmentId, dbx);
  const est = input.establishmentId;
  const file = parsePlanningFile(input.fileName, input.bytes, mondayOf(isoDate.parse(input.week)));
  if (file.shifts.length > MAX_PLANNING_ROWS)
    throw new PlanningError(`${file.shifts.length} horaires dans ce fichier : ${MAX_PLANNING_ROWS} au plus à la fois.`);
  return dbx.transaction(async (tx) => {
    const t = tx as unknown as DB;
    await unSeulGeste(tx, `import_planning:${est}`);
    const E = schema.employees;
    const equipe = await tx
      .select({ id: E.id, firstName: E.firstName, birthName: E.birthName, lastName: E.lastName, team: E.team })
      .from(E)
      .where(and(eq(E.organizationId, ctx.organizationId), eq(E.establishmentId, est), isNull(E.archivedAt)));
    const trouves = new Map([...new Set(file.shifts.map((s) => s.nom))].map((n) => [n, trouverSalarie(n, equipe)]));
    const ids = [...new Set([...trouves.values()].flatMap((e) => (typeof e === "string" ? [] : [e.id])))];
    const dates = file.shifts.map((s) => s.date).sort();
    // Depuis le 1er du mois : la paie du mois en cours en a besoin. Plus loin que deux ans : une année mal tapée.
    const min = `${today.slice(0, 7)}-01`,
      max = addDays(today, 730);
    const clos = await moisClos(t, ctx, est, [...new Set(dates.map((d) => d.slice(0, 7)))]);
    const deja = await dejaPose(t, ctx, ids, dates);
    const laisses: PlanningImport["laisses"] = [];
    const nouveaux: { e: (typeof equipe)[number]; s: FileShift }[] = [];

    const refus = (e: (typeof equipe)[number], s: FileShift): LaisseRaison | null => {
      if (s.date < min) return "passe";
      if (s.date > max) return "loin";
      if (clos.has(s.date.slice(0, 7))) return "clos";
      if (contractEndedBefore(deja.contrats.get(e.id) ?? [], s.date)) return "contrat";
      const h = { date: s.date, startTime: s.start, endTime: s.end };
      if ((deja.absences.get(`${e.id}|${s.date}`) ?? []).some((part) => absenceCoversShift(part, h))) return "absence";
      const p = plage(h);
      const gene = (deja.shifts.get(e.id) ?? []).filter((x) => {
        const q = plage(x);
        return q.start < p.end && p.start < q.end;
      });
      if (!gene.length) return null;
      if (gene.every((x) => x.establishmentId !== est)) return "ailleurs";
      return gene.some((x) => x.date === s.date && x.startTime === s.start && x.endTime === s.end) ? "deja" : "occupe";
    };
    for (const s of file.shifts) {
      const e = trouves.get(s.nom)!;
      const raison = typeof e === "string" ? e : refus(e, s);
      if (typeof e === "string" || raison) {
        laisses.push({ raison: raison as LaisseRaison, nom: typeof e === "string" ? s.nom : nomDe(e), date: s.date });
        continue;
      }
      nouveaux.push({ e, s });
      const siens = deja.shifts.get(e.id) ?? [];
      siens.push({ establishmentId: est, date: s.date, startTime: s.start, endTime: s.end });
      deja.shifts.set(e.id, siens);
    }
    const prets = new Map<string, PlanningImport["prets"][number]>();
    for (const { e, s } of nouveaux) {
      const g = prets.get(e.id) ?? { nom: nomDe(e), shifts: [] };
      g.shifts.push({ date: s.date, start: s.start, end: s.end, breakMinutes: s.breakMinutes });
      prets.set(e.id, g);
    }
    const semaines = [...new Set(nouveaux.map((x) => mondayOf(x.s.date)))].sort();
    const out: PlanningImport = {
      prets: [...prets.values()].map((g) => ({
        ...g,
        shifts: g.shifts.sort((a, b) => `${a.date}${a.start}`.localeCompare(`${b.date}${b.start}`)),
      })),
      total: nouveaux.length,
      semaines,
      laisses,
      absences: file.absences.map(({ nom, date, texte }) => ({ nom, date, texte })),
      illisibles: file.illisibles.map(({ ligne, nom, texte }) => ({ ligne, nom, texte })),
      ids: null,
    };
    if (input.dryRun) return out;
    if (!nouveaux.length) throw new PlanningError("Aucun shift à importer dans ce fichier.");
    if (input.attendus !== undefined && input.attendus !== nouveaux.length)
      throw new PlanningError(
        "Le planning a changé depuis l'aperçu. Regardez l'aperçu à nouveau : rien n'est enregistré.",
      );
    const cree: string[] = [];
    for (let i = 0; i < nouveaux.length; i += 500) {
      const rows = await tx
        .insert(schema.shifts)
        .values(
          nouveaux.slice(i, i + 500).map(({ e, s }) => ({
            organizationId: ctx.organizationId,
            establishmentId: est,
            employeeId: e.id,
            team: e.team,
            date: s.date,
            startTime: s.start,
            endTime: s.end,
            breakMinutes: s.breakMinutes,
            createdBy: ctx.userId,
          })),
        )
        .returning({ id: schema.shifts.id });
      cree.push(...rows.map((r) => r.id));
    }
    for (const m of semaines) await markChanged(tx, ctx, est, m);
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "planning.import",
      entityType: "establishment",
      entityId: est,
      after: { fichier: input.fileName.slice(0, 120), semaines, crees: cree.length, laisses: laisses.length },
    });
    return { ...out, ids: cree };
  });
}

const nomDe = (e: { firstName: string; birthName: string; lastName: string | null }) =>
  `${e.firstName} ${e.lastName || e.birthName}`;

/** Mois clôturés parmi ceux du fichier : leurs lignes sont laissées, les autres mois passent. */
async function moisClos(dbx: DB, ctx: AccessContext, est: string, mois: string[]) {
  const clos = new Set<string>();
  for (const m of mois)
    try {
      await openPeriod(dbx, ctx, est, `${m}-01`);
    } catch (e) {
      seulementRefus(e);
      clos.add(m);
    }
  return clos;
}

/** Contrats, absences et shifts (tous restaurants) des salariés du fichier, veille et lendemain compris. */
async function dejaPose(dbx: DB, ctx: AccessContext, ids: string[], dates: string[]) {
  type Pose = { establishmentId: string; date: string; startTime: string; endTime: string };
  const contrats = new Map<string, (typeof schema.employeeContracts.$inferSelect)[]>();
  const absences = new Map<string, string[]>();
  const shifts = new Map<string, Pose[]>();
  if (!ids.length || !dates.length) return { contrats, absences, shifts };
  const from = addDays(dates[0]!, -1),
    to = addDays(dates.at(-1)!, 1);
  const C = schema.employeeContracts,
    A = schema.planningAbsences,
    S = schema.shifts;
  const [cs, as, ss] = await allFor(dbx, [
    () =>
      dbx
        .select()
        .from(C)
        .where(and(eq(C.organizationId, ctx.organizationId), inArray(C.employeeId, ids))),
    () =>
      dbx
        .select({ employeeId: A.employeeId, date: A.date, part: A.part })
        .from(A)
        .where(
          and(eq(A.organizationId, ctx.organizationId), inArray(A.employeeId, ids), gte(A.date, from), lte(A.date, to)),
        ),
    () =>
      dbx
        .select({
          employeeId: S.employeeId,
          establishmentId: S.establishmentId,
          date: S.date,
          startTime: S.startTime,
          endTime: S.endTime,
        })
        .from(S)
        .where(
          and(
            eq(S.organizationId, ctx.organizationId),
            inArray(S.employeeId, ids),
            gte(S.date, from),
            lte(S.date, to),
            expectedShift(),
          ),
        )
        .orderBy(asc(S.date)),
  ]);
  for (const c of cs) contrats.set(c.employeeId, [...(contrats.get(c.employeeId) ?? []), c]);
  for (const a of as) {
    const k = `${a.employeeId}|${a.date}`;
    absences.set(k, [...(absences.get(k) ?? []), a.part]);
  }
  for (const { employeeId, ...x } of ss) {
    const siens = shifts.get(employeeId!) ?? [];
    siens.push({ ...x, startTime: x.startTime.slice(0, 5), endTime: x.endTime.slice(0, 5) });
    shifts.set(employeeId!, siens);
  }
  return { contrats, absences, shifts };
}

/** Tableau à remplir : l'équipe en lignes, les sept jours de la semaine en colonnes, avec les dates. */
export async function planningImportModel(
  ctx: AccessContext,
  establishmentId: string,
  week: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const monday = mondayOf(isoDate.parse(week));
  const E = schema.employees;
  const equipe = await dbx
    .select({ firstName: E.firstName, birthName: E.birthName, lastName: E.lastName })
    .from(E)
    .where(
      and(
        eq(E.organizationId, ctx.organizationId),
        eq(E.establishmentId, establishmentId),
        isNull(E.archivedAt),
        eq(E.planningHidden, false),
      ),
    )
    .orderBy(asc(E.team), asc(E.firstName), asc(E.birthName));
  return {
    fileName: `planning-a-remplir-${monday}.csv`,
    head: [
      "Salarié",
      ...weekDates(monday).map((d, i) => `${DAY_LABELS[i]} ${d.slice(8)}/${d.slice(5, 7)}/${d.slice(0, 4)}`),
    ],
    rows: equipe.map((e) => [nomDe(e), "", "", "", "", "", "", ""]),
  };
}
