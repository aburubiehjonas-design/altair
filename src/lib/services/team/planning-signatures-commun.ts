import { groupBy } from "@/lib/cache/memo";
import { allFor } from "@/lib/db/concurrency";
import { createHash } from "node:crypto";
import { and, eq, gte, lte, asc, sql, inArray, not } from "drizzle-orm";
import { type DB, schema } from "@/lib/db/pool";
import { shiftAfterLeaving, absenceWhileEmployed } from "@/lib/services/team/expected-shifts";
import { mondayOf, addDays } from "@/lib/team/planning";
import { deMois } from "@/lib/home/dates";
import { frDate } from "@/lib/team/documents";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";

export class PlanningSignatureError extends DomainError {}
export type SignPeriod = "semaine" | "mois";
export type Meta = { ip?: string | null; userAgent?: string | null };

/** Bornes d'une période : la semaine du lundi de `anyDate`, ou le mois de `anyDate`. */
export function periodBounds(period: SignPeriod, anyDate: string): { start: string; end: string } {
  if (!isCalendarDay(anyDate))
    throw new PlanningSignatureError("Date incomplète : choisissez le jour, le mois et l'année.");
  if (period === "semaine") {
    const start = mondayOf(anyDate);
    return { start, end: addDays(start, 6) };
  }
  const [y, m] = anyDate.split("-").map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { start: `${anyDate.slice(0, 7)}-01`, end: `${anyDate.slice(0, 7)}-${String(last).padStart(2, "0")}` };
}
export function periodLabel(period: SignPeriod, start: string, end: string) {
  if (period === "mois") return `mois ${deMois(frDate(start).replace(/^1er /, ""))}`;
  // « semaine du 1er février 2027 au 7 février 2027 » : la fin était coupée sur un téléphone. Mois et année une seule fois.
  const [debut, fin] = [frDate(start), frDate(end)];
  const commun = start.slice(0, 7) === end.slice(0, 7) ? 2 : start.slice(0, 4) === end.slice(0, 4) ? 1 : 0;
  return `semaine du ${debut
    .split(" ")
    .slice(0, 3 - commun)
    .join(" ")} au ${fin}`;
}
export const asPeriod = (v: string): SignPeriod => {
  if (v !== "semaine" && v !== "mois") throw new PlanningSignatureError("Période inconnue.");
  return v;
};

type ShiftLike = { date: string; startTime: string; endTime: string; breakMinutes: number };
type AbsenceLike = { date: string; kind: string; part: string };
/** Empreinte des horaires et absences d'un salarié sur la période (ordre indifférent). */
export function weekContentHash(shifts: ShiftLike[], absences: AbsenceLike[]) {
  const lines = [
    ...shifts.map((s) => `S|${s.date}|${s.startTime.slice(0, 5)}|${s.endTime.slice(0, 5)}|${s.breakMinutes}`),
    ...absences.map((a) => `A|${a.date}|${a.kind}|${a.part}`),
  ].sort();
  return createHash("sha256").update(lines.join("\n")).digest("hex");
}

export async function periodContent(dbx: DB, organizationId: string, employeeId: string, start: string, end: string) {
  const [shifts, absences] = await allFor(dbx, [
    () =>
      dbx
        .select()
        .from(schema.shifts)
        .where(
          and(
            eq(schema.shifts.organizationId, organizationId),
            eq(schema.shifts.employeeId, employeeId),
            gte(schema.shifts.date, start),
            lte(schema.shifts.date, end),
          ),
        )
        .orderBy(asc(schema.shifts.date), asc(schema.shifts.startTime)),
    () =>
      dbx
        .select()
        .from(schema.planningAbsences)
        .where(
          and(
            eq(schema.planningAbsences.organizationId, organizationId),
            eq(schema.planningAbsences.employeeId, employeeId),
            gte(schema.planningAbsences.date, start),
            lte(schema.planningAbsences.date, end),
          ),
        )
        .orderBy(asc(schema.planningAbsences.date)),
  ]);
  const days = [...shifts, ...absences].map((x) => x.date);
  return { shifts, absences, days, hash: weekContentHash(shifts, absences) };
}

interface PeriodContent {
  shifts: (ShiftLike & { id: string; establishmentId: string })[];
  absences: AbsenceLike[];
  /** Jours à signer : sans ceux restés posés après un départ. */
  days: string[];
  hash: string;
}
export type ContentOf = (employeeId: string, start: string, end: string) => Promise<PeriodContent>;

/**
 * Contenus de plusieurs salariés lus en 2 requêtes (RH-14, v0.542), puis découpés en mémoire par période : même tri et même
 * empreinte que `periodContent`. Évite 2 requêtes par salarié et par semaine à chaque ouverture du planning et à l'export.
 */
export async function contentLoader(
  dbx: DB,
  organizationId: string,
  employeeIds: readonly string[],
  from: string,
  to: string,
): Promise<ContentOf> {
  const ids = [...new Set(employeeIds)];
  const [shifts, absences] = ids.length
    ? await Promise.all([
        dbx
          .select({
            id: schema.shifts.id,
            employeeId: schema.shifts.employeeId,
            establishmentId: schema.shifts.establishmentId,
            date: schema.shifts.date,
            startTime: schema.shifts.startTime,
            endTime: schema.shifts.endTime,
            breakMinutes: schema.shifts.breakMinutes,
            gone: sql<boolean>`${shiftAfterLeaving()}`,
          })
          .from(schema.shifts)
          .where(
            and(
              eq(schema.shifts.organizationId, organizationId),
              inArray(schema.shifts.employeeId, ids),
              gte(schema.shifts.date, from),
              lte(schema.shifts.date, to),
            ),
          )
          .orderBy(asc(schema.shifts.date), asc(schema.shifts.startTime)),
        dbx
          .select({
            employeeId: schema.planningAbsences.employeeId,
            date: schema.planningAbsences.date,
            kind: schema.planningAbsences.kind,
            part: schema.planningAbsences.part,
            gone: sql<boolean>`${not(absenceWhileEmployed())}`,
          })
          .from(schema.planningAbsences)
          .where(
            and(
              eq(schema.planningAbsences.organizationId, organizationId),
              inArray(schema.planningAbsences.employeeId, ids),
              gte(schema.planningAbsences.date, from),
              lte(schema.planningAbsences.date, to),
            ),
          )
          .orderBy(asc(schema.planningAbsences.date)),
      ])
    : [[], []];
  // Rangés une fois par salarié (avant : tout l'établissement refiltré pour chaque salarié et chaque semaine).
  const shiftsBy = groupBy(shifts, (x) => String(x.employeeId)),
    absencesBy = groupBy(absences, (x) => x.employeeId);
  return async (employeeId, start, end) => {
    // Hors de la plage chargée : lecture directe (jamais une empreinte fausse).
    if (!ids.includes(employeeId) || start < from || end > to)
      return periodContent(dbx, organizationId, employeeId, start, end);
    const sh = (shiftsBy.get(employeeId) ?? []).filter((x) => x.date >= start && x.date <= end);
    const ab = (absencesBy.get(employeeId) ?? []).filter((x) => x.date >= start && x.date <= end);
    // Jours restés posés après un départ : gardés dans l'empreinte (une signature reste valable), jamais à signer (C02-282).
    const days = [...sh, ...ab].filter((x) => !x.gone).map((x) => x.date);
    return { shifts: sh, absences: ab, days, hash: weekContentHash(sh, ab) };
  };
}
/** Plage qui couvre une période et les mois qu'elle touche (signatures au mois). */
export const coveringRange = (start: string, end: string) => {
  const last = new Date(Date.UTC(Number(end.slice(0, 4)), Number(end.slice(5, 7)), 0)).toISOString().slice(0, 10);
  return { from: `${start.slice(0, 7)}-01`, to: last };
};
