import { rangerPreuve } from "@/lib/services/team/preuves-pointage";
import { randomUUID } from "node:crypto";
import { and, eq, inArray, ne, not, asc, sql, isNull } from "drizzle-orm";
import { z } from "zod";
import { type DB, schema } from "@/lib/db/pool";
import { type AccessContext } from "@/lib/auth/permissions";
import {
  CLOCK_KINDS,
  type ClockKind,
  type ClockSession,
  NIGHT_SERVICE_MAX_MS,
  punchDayCandidates,
  resolvePunchDay,
  allowedNext,
  parisDate,
  parisHHMM,
  startsSoon,
  forgottenDate,
  parisCandidates,
  CLOCK_KIND_LABEL,
} from "@/lib/team/clock";
import { openAfterEnd } from "@/lib/team/missed-out";
import { mondayOf } from "@/lib/team/planning";
import { awayAtStart, expectedShift, publishedToEmployee } from "@/lib/services/team/expected-shifts";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { assertPeriodOpen } from "@/lib/services/finance/period-guard";
import { DomainError } from "@/lib/errors";
import { isCalendarDay } from "@/lib/format/date-heure";

export class ClockError extends DomainError {}

export const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date incomplète : choisissez le jour, le mois et l'année.")
  .refine(isCalendarDay, "Date incomplète : choisissez le jour, le mois et l'année.");
export const kindSchema = z.enum(CLOCK_KINDS, { message: "Type de pointage invalide" });
export const fullName = (e: { firstName: string; lastName: string; birthName: string }) =>
  `${e.firstName} ${e.lastName || e.birthName}`.trim();

export async function loadEmployee(ctx: AccessContext, employeeId: string, dbx: DB) {
  if (!isUuid(employeeId)) throw new ClockError("Salarié introuvable.", { code: "introuvable" });
  const [e] = await dbx
    .select()
    .from(schema.employees)
    .where(and(eq(schema.employees.id, employeeId), eq(schema.employees.organizationId, ctx.organizationId)));
  if (!e) throw new ClockError("Salarié introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, e.establishmentId, dbx);
  return e;
}

/**
 * Salarié qui pointe dans cet établissement : le sien, ou celui où il est prêté (shift ce jour-là ou la veille, même
 * société). L'accès vérifié est celui de l'établissement où l'on pointe : la tablette d'un restaurant n'a pas accès au
 * restaurant de rattachement d'un salarié prêté (avant : « établissement non autorisé » au moment de pointer).
 */
export async function loadPuncher(ctx: AccessContext, employeeId: string, establishmentId: string, at: Date, dbx: DB) {
  await requireEstablishment(ctx, establishmentId, dbx);
  if (!isUuid(employeeId)) throw new ClockError("Salarié introuvable.", { code: "introuvable" });
  const [e] = await dbx
    .select()
    .from(schema.employees)
    .where(and(eq(schema.employees.id, employeeId), eq(schema.employees.organizationId, ctx.organizationId)));
  if (!e) throw new ClockError("Salarié introuvable.", { code: "introuvable" });
  if (
    e.archivedAt ||
    (e.establishmentId !== establishmentId && !(await hasLoanShift(ctx, e.id, establishmentId, at, dbx)))
  )
    throw new ClockError("Ce salarié ne pointe pas dans cet établissement.");
  return e;
}

/* ───────────── Borne ───────────── */

export async function dayEvents(
  ctx: AccessContext,
  establishmentId: string,
  days: string[],
  dbx: DB,
  employeeId?: string,
) {
  return dbx
    .select()
    .from(schema.clockEvents)
    .where(
      and(
        eq(schema.clockEvents.organizationId, ctx.organizationId),
        eq(schema.clockEvents.establishmentId, establishmentId),
        inArray(schema.clockEvents.day, days),
        ne(schema.clockEvents.status, "annule"),
        ...(employeeId ? [eq(schema.clockEvents.employeeId, employeeId)] : []),
      ),
    )
    .orderBy(asc(schema.clockEvents.at));
}

/** Salarié prévu ce jour-là entre 3 h et 5 h (boulangerie, petits déjeuners) ou dans les deux heures qui suivent `hhmm`. */
export async function isOpener(
  ctx: AccessContext,
  establishmentId: string,
  employeeId: string,
  day: string,
  dbx: DB,
  hhmm: string,
): Promise<boolean> {
  const S = schema.shifts;
  const rows = await dbx
    .select({ startTime: S.startTime })
    .from(S)
    .where(
      and(
        eq(S.organizationId, ctx.organizationId),
        eq(S.establishmentId, establishmentId),
        eq(S.employeeId, employeeId),
        eq(S.date, day),
      ),
    );
  return rows.some((s) => startsSoon(s.startTime, hhmm));
}

/** Journée de service d'un pointage de ce salarié (RH-05) : services de nuit et ouvertures avant 5 h. */
export async function punchDay(
  ctx: AccessContext,
  establishmentId: string,
  employeeId: string,
  at: Date,
  kind: ClockKind | null,
  dbx: DB,
): Promise<string> {
  return (await punchMoment(ctx, establishmentId, employeeId, at, kind, dbx)).day;
}

/** Comme `punchDay`, et si la personne ouvre ce matin (service prévu tôt, tours 17 et 18). */
export async function punchMoment(
  ctx: AccessContext,
  establishmentId: string,
  employeeId: string,
  at: Date,
  kind: ClockKind | null,
  dbx: DB,
): Promise<{ day: string; opener: boolean }> {
  const hhmm = parisHHMM(at);
  const opener = hhmm < "05:00" && (await isOpener(ctx, establishmentId, employeeId, parisDate(at), dbx, hhmm));
  const ev = await dayEvents(ctx, establishmentId, punchDayCandidates(at), dbx, employeeId);
  const lastOf = (d: string) => {
    const mine = ev.filter((x) => x.day === d && x.at.getTime() <= at.getTime());
    const l = mine[mine.length - 1];
    return l ? { kind: l.kind as ClockKind, at: l.at } : null;
  };
  return { day: resolvePunchDay(at, kind, lastOf, opener), opener };
}

export const punchSchema = z.object({
  establishmentId: z.string().uuid("Établissement invalide"),
  employeeId: z.string().uuid("Salarié invalide"),
  kind: kindSchema,
});
type PunchSource = "borne" | "qr" | "telephone";
const PUNCH_AUDIT: Record<PunchSource, string> = {
  borne: "clock.punch",
  qr: "clock.punch_qr",
  telephone: "clock.punch_phone",
};
/** Pointage refusé car il ne suit pas le dernier. Sur le téléphone, la page a pu rester ouverte pendant un pointage à la borne. */
function wrongOrder(source: PunchSource, at: Date | null, last: ClockKind | null): string {
  if (source === "borne") return "Ce pointage ne suit pas le précédent : actualisez la borne.";
  const next = source === "qr" ? "scannez à nouveau le code de la borne" : "choisissez un bouton ci-dessous";
  if (!last || !at) return `Ce pointage ne suit pas le précédent : ${next}.`;
  return `Rien n'est enregistré : votre dernier pointage est « ${CLOCK_KIND_LABEL[last]} » à ${parisHHMM(at).replace(":", " h ")}. Pour la suite, ${next}.`;
}
type Proof = { data: Buffer; mime: string };
/**
 * Pointage et preuves (signature, photo) ensemble ou pas du tout : enregistrés l'un après l'autre, une panne entre les deux
 * laissait un pointage sans signature, annoncé « rien n'a été enregistré » (appli Pointeuse, tour 9). Les preuves de plus
 * de 31 jours sont effacées par le planificateur (`purgeExpiredPunchProofs`), plus à chaque pointage.
 */
export async function record(
  ctx: AccessContext,
  e: typeof schema.employees.$inferSelect,
  establishmentId: string,
  kind: ClockKind,
  now: Date,
  dbx: DB,
  source: PunchSource,
  proofs: { signature: Proof; photo?: Proof | null; photoMissing?: boolean },
  geo: { distanceM: number; accuracyM: number } | null = null,
  mealTaken: boolean | null = null,
) {
  const day = await punchDay(ctx, establishmentId, e.id, now, kind, dbx);
  // Mois clos (FIN-004) : la nuit du 1er, la journée de service peut encore appartenir au mois clôturé.
  await assertPeriodOpen(dbx, ctx.organizationId, establishmentId, day, (m) => new ClockError(m));
  // Fichiers rangés avant la transaction (C12-010) : s'ils ne passent pas, rien n'est enregistré et la borne le dit.
  const id = randomUUID();
  const signature = await rangerPreuve("signature", ctx.organizationId, id, proofs.signature);
  const photo = proofs.photo ? await rangerPreuve("photo", ctx.organizationId, id, proofs.photo) : null;
  return dbx.transaction(async (tx) => {
    // Course au pointage (TEC-006) : verrou par salarié, puis relecture du dernier pointage DANS la transaction.
    // Deux appuis simultanés (borne + téléphone, réseau lent) passent l'un après l'autre : le second voit le premier.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`clock:${e.id}`}))`);
    const mine = await dayEvents(ctx, establishmentId, [day], tx, e.id);
    const last = (mine[mine.length - 1]?.kind ?? null) as ClockKind | null;
    // Coupure, départ du midi oublié : l'arrivée du soir s'enregistre, le départ manquant se dit dans « Mes heures » (tour 177).
    const restarts = async () =>
      kind === "in" &&
      !!last &&
      !!openAfterEnd(await dayShiftsOf(ctx, establishmentId, e.id, day, tx), mine.at(-1)!.at, now)?.restart;
    if (!allowedNext(last).includes(kind) && !(await restarts()))
      throw new ClockError(wrongOrder(source, last && mine[mine.length - 1]!.at, last));
    if (last && now.getTime() - mine[mine.length - 1]!.at.getTime() < 60_000)
      throw new ClockError("Pointage déjà enregistré il y a moins d'une minute.");
    const [row] = await tx
      .insert(schema.clockEvents)
      .values({
        id,
        organizationId: ctx.organizationId,
        establishmentId,
        employeeId: e.id,
        kind,
        at: now,
        day,
        source,
        status: "ok",
        createdBy: ctx.userId,
        geoDistanceM: geo?.distanceM ?? null,
        geoAccuracyM: geo?.accuracyM ?? null,
        mealTaken,
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: PUNCH_AUDIT[source],
      entityType: "clock_event",
      entityId: row!.id,
      after: {
        employeeId: e.id,
        kind,
        at: now.toISOString(),
        ...(geo ? { distanceM: geo.distanceM } : {}),
        ...(mealTaken !== null ? { mealTaken } : {}),
      },
    });
    const proof = { eventId: row!.id, organizationId: ctx.organizationId };
    await tx.insert(schema.clockEventSignatures).values({ ...proof, ...signature });
    if (photo) await tx.insert(schema.clockEventPhotos).values({ ...proof, ...photo });
    if (proofs.photoMissing)
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "clock.photo_missing",
        entityType: "clock_event",
        entityId: row!.id,
        after: { employeeId: e.id, kind, reason: "photo tirée au sort mais absente" },
      });
    return { id: row!.id, firstName: e.firstName, kind, time: parisHHMM(now) };
  });
}

/** Shifts d'un salarié dans ce restaurant ce jour-là ; `published` : seulement ce qu'il voit lui-même. */
export async function dayShiftsOf(
  ctx: AccessContext,
  establishmentId: string,
  employeeId: string,
  day: string,
  dbx: Pick<DB, "select">,
  published = false,
) {
  const S = schema.shifts,
    W = schema.planningWeeks;
  return dbx
    .select({ id: S.id, date: S.date, startTime: S.startTime, endTime: S.endTime, breakMinutes: S.breakMinutes })
    .from(S)
    .leftJoin(W, and(eq(W.establishmentId, S.establishmentId), eq(W.weekStart, mondayOf(day))))
    .where(
      and(
        eq(S.organizationId, ctx.organizationId),
        eq(S.establishmentId, establishmentId),
        eq(S.employeeId, employeeId),
        eq(S.date, day),
        expectedShift(),
        ...(published ? [publishedToEmployee(), not(awayAtStart())] : []),
      ),
    );
}

/** Le salarié a-t-il un shift (prêt) dans cet établissement le jour de service de `now` ou la veille (nuit) ? */
export async function hasLoanShift(
  ctx: AccessContext,
  employeeId: string,
  establishmentId: string,
  now: Date,
  dbx: DB,
) {
  const days = [...new Set(punchDayCandidates(now))];
  const [r] = await dbx
    .select({ id: schema.shifts.id })
    .from(schema.shifts)
    .where(
      and(
        eq(schema.shifts.organizationId, ctx.organizationId),
        eq(schema.shifts.employeeId, employeeId),
        eq(schema.shifts.establishmentId, establishmentId),
        inArray(schema.shifts.date, days),
      ),
    )
    .limit(1);
  return !!r;
}

/**
 * Audit RH du 21/12 (RH-19, K-668) : fiche salarié du compte connecté qui peut pointer dans cet établissement depuis son
 * téléphone : sa fiche de rattachement, ou une fiche prêtée (shift ce jour-là dans cet établissement, même société, la
 * règle de la borne). Null sinon.
 */
export async function myEmployeeFor(ctx: AccessContext, establishmentId: string, now: Date, dbx: DB) {
  const mine = await dbx
    .select()
    .from(schema.employees)
    .where(
      and(
        eq(schema.employees.organizationId, ctx.organizationId),
        eq(schema.employees.userId, ctx.userId),
        isNull(schema.employees.archivedAt),
      ),
    );
  const home = mine.find((e) => e.establishmentId === establishmentId);
  if (home) return { e: home, loan: false };
  for (const e of mine) if (await hasLoanShift(ctx, e.id, establishmentId, now, dbx)) return { e, loan: true };
  return null;
}

/** Refus de pointer ici : un compte relié à aucune fiche n'accuse pas le planning, qui n'y est pour rien. */
export async function refusPasIci(ctx: AccessContext, refus: ClockError, dbx: DB) {
  const [fiche] = await dbx
    .select({ id: schema.employees.id })
    .from(schema.employees)
    .where(
      and(
        eq(schema.employees.organizationId, ctx.organizationId),
        eq(schema.employees.userId, ctx.userId),
        isNull(schema.employees.archivedAt),
      ),
    )
    .limit(1);
  if (fiche) return refus;
  return new ClockError("ALTAIR ne trouve pas votre fiche salarié. Demandez à votre responsable de vous inviter.");
}

export const MAX_PUNCH_SIGNATURE = 60 * 1024;

export async function qrSettings(organizationId: string, establishmentId: string, dbx: DB) {
  const [r] = await dbx
    .select()
    .from(schema.clockQrSettings)
    .where(
      and(
        eq(schema.clockQrSettings.establishmentId, establishmentId),
        eq(schema.clockQrSettings.organizationId, organizationId),
      ),
    );
  return r ?? null;
}

export async function loadEvent(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new ClockError("Pointage introuvable.", { code: "introuvable" });
  const [e] = await dbx
    .select()
    .from(schema.clockEvents)
    .where(and(eq(schema.clockEvents.id, id), eq(schema.clockEvents.organizationId, ctx.organizationId)));
  if (!e) throw new ClockError("Pointage introuvable.", { code: "introuvable" });
  await requireEstablishment(ctx, e.establishmentId, dbx);
  return e;
}

/**
 * Heure de Paris d'une journée de service (avant 5 h, le lendemain calendaire). RHP-23 (v0.598) : la nuit du changement
 * d'heure, une heure qui n'existe pas est refusée, et une heure vécue deux fois demande de dire laquelle.
 */
export function parisInstant(day: string, hhmm: string, dst?: "ete" | "hiver"): Date {
  const c = parisCandidates(day, hhmm);
  if (!c.length)
    throw new ClockError(`${hhmm} n'existe pas cette nuit-là (passage à l'heure d'été : de 2 h on passe à 3 h).`);
  if (c.length === 2 && !dst)
    throw new ClockError(
      `Heure ambiguë : cette nuit-là, ${hhmm} a lieu deux fois (changement d'heure). Précisez « avant » ou « après » le changement.`,
    );
  return c.length === 2 && dst === "hiver" ? c[1]! : c[0]!;
}

/** L'heure dite convient-elle à une période restée ouverte ? Celle du midi ne répond pas à l'oubli du soir (tour 177). */
export function fitsMissingOut(day: string, hhmm: string, sessions: readonly ClockSession[]): boolean {
  return sessions.some((s, i) => {
    if (s.end) return false;
    const at = parisCandidates(forgottenDate(day, hhmm, "out", [{ kind: "in", at: s.start }]), hhmm)[0];
    if (!at) return false;
    const next = sessions[i + 1];
    return at > s.start && at.getTime() - s.start.getTime() <= NIGHT_SERVICE_MAX_MS && (!next || at < next.start);
  });
}
