import { type ABSENCE_KIND_CODES } from "@/lib/db/value-lists";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { type DB, schema } from "@/lib/db/pool";
import { hasPermission, memberSubject, type AccessContext } from "@/lib/auth/permissions";
import { ABSENCE_KINDS } from "@/lib/team/planning";
import { requireEstablishment } from "@/lib/services/core/scope";
import { myEmployee } from "@/lib/services/team/my-employee";
import { DomainError } from "@/lib/errors";
import { isCalendarDay, jourParis } from "@/lib/format/date-heure";

export type AbsenceKindCode = (typeof ABSENCE_KIND_CODES)[number];

export const frDay = (d: string) => d.split("-").reverse().join("/");
/** « Congé payé du 02/12 au 05/12 », « Repos hebdomadaire le 03/12 (matin) ». */
export const describeRequest = (r: { kind: string; startDate: string; endDate: string; part: string }) =>
  `${ABSENCE_KINDS.find((k) => k.code === r.kind)?.label ?? r.kind} ${r.startDate === r.endDate ? `le ${frDay(r.startDate)}` : `du ${frDay(r.startDate)} au ${frDay(r.endDate)}`}${r.part === "matin" ? " (matin)" : r.part === "apres_midi" ? " (après-midi)" : ""}`;

export class SpaceError extends DomainError {}

export const isUuid = (v: string) => z.string().uuid().safeParse(v).success;
export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
  .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année.");
export const todayParis = () => jourParis();
export const INVITE_DAYS = 7;

/* ── Fiche du salarié connecté ─────────────────────────────────────────── */

/** Fiche salarié reliée au compte connecté dans l'organisation active (la plus récente si plusieurs). */
export async function requireMe(ctx: AccessContext, dbx: DB) {
  const me = await myEmployee(ctx, dbx);
  if (!me) throw new SpaceError("ALTAIR ne trouve pas votre fiche salarié. Demandez à votre responsable.");
  return me;
}

/** Absence d'un collègue vue par un salarié : jamais le motif. */
export const COLLEAGUE_ABSENT = "absent";
export const MAX_FILE_BYTES = 5 * 1024 * 1024;

/** Type réel du fichier d'après ses premiers octets (le type annoncé par le navigateur n'est pas fiable). */
export function sniffMime(b: Uint8Array): string | null {
  const starts = (...sig: number[]) => sig.every((x, i) => b[i] === x);
  if (starts(0x25, 0x50, 0x44, 0x46, 0x2d)) return "application/pdf";
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (starts(0x52, 0x49, 0x46, 0x46) && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50)
    return "image/webp";
  return null;
}

/**
 * Salariés qui peuvent ouvrir Mon planning : compte actif, encore membre de la société (un accès retiré garde `user_id`), avec
 * le droit de voir son espace (un accès « HACCP » seul ne l'ouvre pas).
 */
export async function employeesWithAccess(
  organizationId: string,
  employeeIds: string[],
  dbx: DB,
): Promise<Set<string>> {
  if (!employeeIds.length) return new Set();
  const E = schema.employees,
    M = schema.memberships;
  const rows = await dbx
    .select({
      id: E.id,
      role: M.role,
      permissionsAdded: M.permissionsAdded,
      permissionsRemoved: M.permissionsRemoved,
    })
    .from(E)
    .innerJoin(M, and(eq(M.userId, E.userId), eq(M.organizationId, E.organizationId)))
    .innerJoin(schema.users, and(eq(schema.users.id, M.userId), isNull(schema.users.disabledAt)))
    .where(and(eq(E.organizationId, organizationId), inArray(E.id, employeeIds)));
  return new Set(rows.filter((r) => hasPermission(memberSubject(r), "self.view")).map((r) => r.id));
}

export async function loadEmployeeFor(ctx: AccessContext, employeeId: string, dbx: DB, lock = false) {
  if (!isUuid(employeeId)) throw new SpaceError("Salarié introuvable.", { code: "introuvable" });
  const query = dbx
    .select()
    .from(schema.employees)
    .where(and(eq(schema.employees.id, employeeId), eq(schema.employees.organizationId, ctx.organizationId)));
  const [e] = await (lock ? query.for("no key update") : query);
  if (!e) throw new SpaceError("Salarié introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, e.establishmentId, dbx);
  return e;
}
