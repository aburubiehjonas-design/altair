/**
 * Signature du planning (v0.272, demande du porteur du 08/12) : le responsable envoie à signer une semaine terminée
 * (lundi → dimanche) ou un mois entier (1er → dernier jour). Chaque salarié concerné reçoit un e-mail et signe la période
 * en une fois dans « Mon planning ».
 *
 * Une seule signature par salarié : tracée la première fois, gardée (`employee_signatures`), puis apposée à chaque clic
 * « Je signe ». La preuve de chaque signature est son journal : compte connecté, date et heure, adresse IP, appareil et
 * empreinte des horaires signés. Si le planning de la période change ensuite, la signature n'est plus à jour : à signer
 * à nouveau. Une semaine est couverte par sa signature ou par celles des mois qui la contiennent.
 */
import { rangerParNom } from "@/lib/format/ordre";
import { myEmployee } from "@/lib/services/team/my-employee";
import { seesCivilStatus } from "@/lib/services/team/team-commun";
import { mustChangePassword, OWN_PASSWORD_REQUIRED } from "@/lib/services/team/own-password";
import { groupBy } from "@/lib/cache/memo";
import { createHash } from "node:crypto";
import { and, asc, desc, eq, gte, inArray, isNotNull, lte, not, or, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { employeeTransfers, homeOn } from "@/lib/services/team/employee-homes";
import { absenceWhileEmployed, expectedShift, shiftAfterLeaving } from "@/lib/services/team/expected-shifts";
import { assertPermission, canAccessEstablishment, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { DrawnSignatureError, cleanInitials, initialsOf, parseDrawnSignature } from "@/lib/documents/drawn-signature";
import { absenceLabel, addDays, fmtHours, mondayOf, workedMinutes } from "@/lib/team/planning";
import { frDate } from "@/lib/team/documents";
import { assertNotAssistance } from "@/lib/services/core/assistance-guard";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { employeesWithAccess } from "@/lib/services/team/employee-commun";
import { dispatchNotification, settleNotifications } from "@/lib/services/core/notification-center";
import { membersWith } from "@/lib/services/core/notification-commun";
import { loadAccessContext, moduleOuvert } from "@/lib/services/core/access";
import { DomainError } from "@/lib/errors";
import { chacun } from "@/lib/ops/chacun";
import { isCalendarDay } from "@/lib/format/date-heure";
import { recommenceSiDoublon } from "@/lib/db/deux-personnes";

export class PlanningSignatureError extends DomainError {}
export type SignPeriod = "semaine" | "mois";
type Meta = { ip?: string | null; userAgent?: string | null };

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
  if (period === "mois") return `mois de ${frDate(start).replace(/^1er /, "")}`;
  // « semaine du 1er février 2027 au 7 février 2027 » : la fin était coupée sur un téléphone. Mois et année une seule fois.
  const [debut, fin] = [frDate(start), frDate(end)];
  const commun = start.slice(0, 7) === end.slice(0, 7) ? 2 : start.slice(0, 4) === end.slice(0, 4) ? 1 : 0;
  return `semaine du ${debut
    .split(" ")
    .slice(0, 3 - commun)
    .join(" ")} au ${fin}`;
}
const asPeriod = (v: string): SignPeriod => {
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

async function periodContent(dbx: DB, organizationId: string, employeeId: string, start: string, end: string) {
  const [shifts, absences] = await Promise.all([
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
  shifts: (ShiftLike & { id: string })[];
  absences: AbsenceLike[];
  /** Jours à signer : sans ceux restés posés après un départ. */
  days: string[];
  hash: string;
}
type ContentOf = (employeeId: string, start: string, end: string) => Promise<PeriodContent>;

/**
 * Contenus de plusieurs salariés lus en 2 requêtes (RH-14, v0.542), puis découpés en mémoire par période : même tri et même
 * empreinte que `periodContent`. Évite 2 requêtes par salarié et par semaine à chaque ouverture du planning et à l'export.
 */
async function contentLoader(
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
const coveringRange = (start: string, end: string) => {
  const last = new Date(Date.UTC(Number(end.slice(0, 4)), Number(end.slice(5, 7)), 0)).toISOString().slice(0, 10);
  return { from: `${start.slice(0, 7)}-01`, to: last };
};

async function me(ctx: AccessContext, dbx: DB) {
  assertPermission(ctx, "self.view");
  const e = await myEmployee(ctx, dbx);
  if (!e) throw new PlanningSignatureError("Votre compte n'est relié à aucune fiche salarié.");
  return e;
}

/* ── Côté salarié ──────────────────────────────────────────────────────── */

/** Signature gardée du salarié connecté (null : il la tracera à sa première signature). */
export async function mySignatureOnFile(ctx: AccessContext, dbx: DB = defaultDb) {
  const e = await me(ctx, dbx);
  const [r] = await dbx
    .select({
      png: schema.employeeSignatures.png,
      initials: schema.employeeSignatures.initials,
      createdAt: schema.employeeSignatures.createdAt,
    })
    .from(schema.employeeSignatures)
    .where(
      and(
        eq(schema.employeeSignatures.organizationId, ctx.organizationId),
        eq(schema.employeeSignatures.employeeId, e.id),
      ),
    );
  const auto = initialsOf(e.firstName, e.lastName);
  return r
    ? {
        dataUrl: `data:image/png;base64,${Buffer.from(r.png).toString("base64")}`,
        createdAt: r.createdAt,
        initials: r.initials ?? auto,
        initialsCustom: !!r.initials,
        autoInitials: auto,
      }
    : null;
}

/** Paraphe automatique du salarié connecté (initiales), avant même d'avoir tracé sa signature. */
export async function myAutoInitials(ctx: AccessContext, dbx: DB = defaultDb) {
  const e = await me(ctx, dbx);
  return initialsOf(e.firstName, e.lastName);
}

/**
 * Mon planning › Ma signature (v0.286) : le salarié trace ou refait sa signature et règle son paraphe. La même signature sert
 * au planning et à tous ses documents (contrats, avenants…) ; le paraphe figure en bas de chaque page des contrats.
 */
export const saveMySignature = recommenceSiDoublon(saveMySignatureUneFois);
async function saveMySignatureUneFois(
  ctx: AccessContext,
  input: { drawing?: string | null; initials?: string | null },
  meta: Meta = {},
  dbx: DB = defaultDb,
) {
  assertNotAssistance((m) => new PlanningSignatureError(m));
  const e = await me(ctx, dbx);
  let png: Uint8Array | null, initials: string | null;
  try {
    png = parseDrawnSignature(input.drawing ?? "");
    initials = cleanInitials(input.initials);
  } catch (err) {
    if (err instanceof DrawnSignatureError) throw new PlanningSignatureError(err.message);
    throw err;
  }
  const ES = schema.employeeSignatures;
  const [onFile] = await dbx
    .select({ id: ES.id })
    .from(ES)
    .where(and(eq(ES.organizationId, ctx.organizationId), eq(ES.employeeId, e.id)));
  if (!onFile && !png) throw new PlanningSignatureError("Tracez votre signature dans le cadre.");
  const ip = meta.ip?.slice(0, 64) ?? null,
    userAgent = meta.userAgent?.slice(0, 300) ?? null;
  await dbx.transaction(async (tx) => {
    if (onFile)
      await tx
        .update(ES)
        .set({
          ...(png ? { png: Buffer.from(png), userId: ctx.userId, ip, userAgent, createdAt: new Date() } : {}),
          initials,
        })
        .where(eq(ES.id, onFile.id));
    else
      await tx.insert(ES).values({
        organizationId: ctx.organizationId,
        employeeId: e.id,
        png: Buffer.from(png!),
        initials,
        userId: ctx.userId,
        ip,
        userAgent,
      });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: png ? "planning.signature_saved" : "employee.initials_set",
      entityType: "employee",
      entityId: e.id,
      establishmentId: e.establishmentId,
      ip,
      after: { redrawn: !!png, initials, userAgent },
    });
  });
}

export interface PendingSignature {
  period: SignPeriod;
  start: string;
  end: string;
  label: string;
  sentAt: Date;
  signedAt: Date | null;
  upToDate: boolean;
  days: { date: string; text: string }[];
  total: string;
  /** Empreinte des horaires montrés : renvoyée à la signature, pour ne jamais signer autre chose que ce qui a été lu. */
  hash: string;
}

/** Un an de semaines et de mois : une période jamais signée ne sort plus de la liste au bout de trois mois (tour 62). */
const MY_REQUESTS = 70;
/** Périodes déjà signées gardées à l'écran, les plus récentes. */
const MY_SIGNED = 12;

/**
 * Périodes envoyées à signer au salarié connecté (les plus récentes d'abord), ses horaires et l'état de sa signature. Une
 * semaine dont les mois sont signés tels quels est signée, comme pour le responsable (`stateFor`).
 */
export async function myPendingSignatures(ctx: AccessContext, dbx: DB = defaultDb): Promise<PendingSignature[]> {
  const e = await me(ctx, dbx);
  const R = schema.planningSignatureRequests,
    P = schema.planningSignatures;
  const reqs = await dbx
    .select()
    .from(R)
    .where(and(eq(R.organizationId, ctx.organizationId), eq(R.employeeId, e.id)))
    .orderBy(desc(R.periodStart))
    .limit(MY_REQUESTS);
  const sigs = reqs.length
    ? await dbx
        .select({ period: P.period, start: P.weekStart, hash: P.contentHash, signedAt: P.signedAt })
        .from(P)
        .where(and(eq(P.organizationId, ctx.organizationId), eq(P.employeeId, e.id)))
    : [];
  const idle = new Set(
    reqs.length
      ? (
          await dbx
            .select({ id: schema.shifts.id })
            .from(schema.shifts)
            .where(
              and(
                eq(schema.shifts.organizationId, ctx.organizationId),
                eq(schema.shifts.employeeId, e.id),
                gte(schema.shifts.date, reqs[reqs.length - 1]!.periodStart),
                not(expectedShift()),
              ),
            )
        ).map((x) => x.id)
      : [],
  );
  const out: PendingSignature[] = [];
  if (!reqs.length) return out;
  // Toutes les périodes en 2 requêtes : cette liste est lue à chaque ouverture de Mon planning.
  const { from, to } = coveringRange(
    reqs.reduce((d, r) => (r.periodStart < d ? r.periodStart : d), reqs[0]!.periodStart),
    reqs.reduce((d, r) => (r.periodEnd > d ? r.periodEnd : d), reqs[0]!.periodEnd),
  );
  const content = await contentLoader(dbx, ctx.organizationId, [e.id], from, to);
  /** Date à laquelle les mois d'une semaine ont été signés, si leurs horaires n'ont pas changé depuis. */
  const signedByMonths = async (start: string, end: string): Promise<Date | null> => {
    let at: Date | null = null;
    for (const m of new Set([start.slice(0, 7), end.slice(0, 7)])) {
      const b = periodBounds("mois", `${m}-01`);
      const s = sigs.find((x) => x.period === "mois" && x.start === b.start);
      if (!s || (await content(e.id, b.start, b.end)).hash !== s.hash) return null;
      if (!at || s.signedAt > at) at = s.signedAt;
    }
    return at;
  };
  let signed = 0;
  for (const r of reqs) {
    const c = await content(e.id, r.periodStart, r.periodEnd);
    // L'empreinte garde tout le planning ; on ne montre pas à signer un service prévu un jour d'absence (C02-050).
    const planned = c.shifts.filter((s) => !idle.has(s.id));
    const sig = sigs.find((s) => s.period === r.period && s.start === r.periodStart);
    const own = !!sig && sig.hash === c.hash;
    const byMonths = !own && r.period === "semaine" ? await signedByMonths(r.periodStart, r.periodEnd) : null;
    if ((own || byMonths) && ++signed > MY_SIGNED) continue;
    const byDay = new Map<string, string[]>();
    for (const s of planned)
      byDay.set(s.date, [
        ...(byDay.get(s.date) ?? []),
        `${s.startTime.slice(0, 5)} – ${s.endTime.slice(0, 5)}${s.breakMinutes ? ` (pause ${s.breakMinutes} min)` : ""}`,
      ]);
    for (const a of c.absences)
      byDay.set(a.date, [
        ...(byDay.get(a.date) ?? []),
        `${absenceLabel(a.kind)}${a.part === "matin" ? " (matin)" : a.part === "apres_midi" ? " (après-midi)" : ""}`,
      ]);
    const days: { date: string; text: string }[] = [];
    for (let d = r.periodStart; d <= r.periodEnd; d = addDays(d, 1))
      days.push({ date: d, text: byDay.get(d)?.join(", ") ?? "Repos" });
    out.push({
      period: r.period as SignPeriod,
      start: r.periodStart,
      end: r.periodEnd,
      label: periodLabel(r.period as SignPeriod, r.periodStart, r.periodEnd),
      sentAt: r.sentAt,
      signedAt: byMonths ?? sig?.signedAt ?? null,
      upToDate: own || !!byMonths,
      hash: c.hash,
      days,
      total: fmtHours(planned.reduce((t, s) => t + workedMinutes(s), 0)),
    });
  }
  return out;
}

/**
 * Le salarié signe une période qui lui a été envoyée. Première fois : signature tracée obligatoire, gardée ensuite.
 * Les fois suivantes : un clic, la signature gardée est apposée. Journal : compte, date, IP, appareil, empreinte.
 */
export async function signMyPeriod(
  ctx: AccessContext,
  periodIn: string,
  start: string,
  drawing: string | null,
  meta: Meta = {},
  dbx: DB = defaultDb,
  /** Empreinte des horaires lus par le salarié : si le planning a changé depuis, rien n'est signé. */
  seenHash?: string | null,
) {
  assertNotAssistance((m) => new PlanningSignatureError(m));
  const period = asPeriod(periodIn);
  const e = await me(ctx, dbx);
  const b = periodBounds(period, start);
  if (b.start !== start) throw new PlanningSignatureError("Période invalide.");
  if (await mustChangePassword(ctx.userId, dbx)) throw new PlanningSignatureError(OWN_PASSWORD_REQUIRED);
  const R = schema.planningSignatureRequests;
  const [req] = await dbx
    .select({ id: R.id })
    .from(R)
    .where(
      and(
        eq(R.organizationId, ctx.organizationId),
        eq(R.employeeId, e.id),
        eq(R.period, period),
        eq(R.periodStart, b.start),
      ),
    );
  if (!req) throw new PlanningSignatureError("Cette période ne vous a pas été envoyée à signer.");
  const ES = schema.employeeSignatures;
  const [onFile] = await dbx
    .select({ png: ES.png })
    .from(ES)
    .where(and(eq(ES.organizationId, ctx.organizationId), eq(ES.employeeId, e.id)));
  let png: Uint8Array;
  if (onFile) png = new Uint8Array(onFile.png);
  else {
    let drawn: Uint8Array | null;
    try {
      drawn = parseDrawnSignature(drawing ?? "");
    } catch (err) {
      if (err instanceof DrawnSignatureError) throw new PlanningSignatureError(err.message);
      throw err;
    }
    if (!drawn)
      throw new PlanningSignatureError("Tracez votre signature : elle sera gardée pour vos prochaines signatures.");
    png = drawn;
  }
  const { hash } = await periodContent(dbx, ctx.organizationId, e.id, b.start, b.end);
  if (seenHash && seenHash !== hash)
    throw new PlanningSignatureError(
      "Vos horaires viennent d'être modifiés : rien n'est signé. Relisez-les ci-dessus, puis signez.",
    );
  const T = schema.planningSignatures;
  const [already] = await dbx
    .select({ hash: T.contentHash })
    .from(T)
    .where(
      and(
        eq(T.organizationId, ctx.organizationId),
        eq(T.employeeId, e.id),
        eq(T.period, period),
        eq(T.weekStart, b.start),
      ),
    );
  // Mêmes horaires déjà signés (deuxième appui, page restée ouverte ailleurs) : la date de la vraie signature est gardée.
  if (already?.hash === hash) return;
  const ip = meta.ip?.slice(0, 64) ?? null,
    userAgent = meta.userAgent?.slice(0, 300) ?? null;
  await dbx.transaction(async (tx) => {
    if (!onFile) {
      await tx
        .insert(ES)
        .values({
          organizationId: ctx.organizationId,
          employeeId: e.id,
          png: Buffer.from(png),
          userId: ctx.userId,
          ip,
          userAgent,
        })
        .onConflictDoNothing();
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "planning.signature_saved",
        entityType: "employee",
        entityId: e.id,
        establishmentId: e.establishmentId,
        ip,
      });
    }
    const values = {
      contentHash: hash,
      signaturePng: Buffer.from(png),
      signedAt: new Date(),
      userId: ctx.userId,
      establishmentId: e.establishmentId,
      periodEnd: b.end,
      ip,
      userAgent,
    };
    await tx
      .insert(T)
      .values({ organizationId: ctx.organizationId, employeeId: e.id, period, weekStart: b.start, ...values })
      .onConflictDoUpdate({ target: [T.employeeId, T.period, T.weekStart], set: values });
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "planning.sign",
      entityType: "employee",
      entityId: e.id,
      establishmentId: e.establishmentId,
      ip,
      after: { period, start: b.start, end: b.end, hash, userAgent },
    });
  });
}

/* ── Côté responsable ──────────────────────────────────────────────────── */

export type SignatureStatus = "signe" | "a_resigner" | "envoye" | "non_envoye";
export interface SignatureState {
  status: SignatureStatus;
  signedAt: Date | null;
  sentAt: Date | null;
  via: SignPeriod | null;
}

/** Salariés de l'établissement avec au moins un shift ou une absence sur la période, avant leur départ (C02-282). */
async function periodEmployees(ctx: AccessContext, establishmentId: string, start: string, end: string, dbx: DB) {
  const [sh, ab, transfers] = await Promise.all([
    dbx
      .selectDistinct({ id: schema.shifts.employeeId })
      .from(schema.shifts)
      .where(
        and(
          eq(schema.shifts.organizationId, ctx.organizationId),
          eq(schema.shifts.establishmentId, establishmentId),
          isNotNull(schema.shifts.employeeId),
          not(shiftAfterLeaving()),
          gte(schema.shifts.date, start),
          lte(schema.shifts.date, end),
        ),
      ),
    dbx
      .selectDistinct({
        id: schema.planningAbsences.employeeId,
        date: schema.planningAbsences.date,
        establishmentId: schema.employees.establishmentId,
      })
      .from(schema.planningAbsences)
      .innerJoin(schema.employees, eq(schema.employees.id, schema.planningAbsences.employeeId))
      .where(
        and(
          eq(schema.planningAbsences.organizationId, ctx.organizationId),
          absenceWhileEmployed(),
          gte(schema.planningAbsences.date, start),
          lte(schema.planningAbsences.date, end),
        ),
      ),
    employeeTransfers(ctx.organizationId, dbx),
  ]);
  // Une absence appartient au restaurant de rattachement ce jour-là, pas à l'actuel (C02-110).
  const away = ab.filter((x) => homeOn(transfers, x, x.date) === establishmentId);
  const ids = [...new Set([...sh.map((x) => x.id!), ...away.map((x) => x.id)])];
  if (!ids.length) return [];
  return dbx
    .select({
      id: schema.employees.id,
      firstName: schema.employees.firstName,
      lastName: schema.employees.lastName,
      userId: schema.employees.userId,
      archivedAt: schema.employees.archivedAt,
      email: schema.users.email,
    })
    .from(schema.employees)
    .leftJoin(schema.users, eq(schema.users.id, schema.employees.userId))
    .where(and(eq(schema.employees.organizationId, ctx.organizationId), inArray(schema.employees.id, ids)))
    .orderBy(asc(schema.employees.lastName), asc(schema.employees.firstName))
    .then((l) =>
      rangerParNom(
        l,
        (x) => x.lastName,
        (x) => x.firstName,
      ),
    );
}

/** État d'un salarié pour une période : sa signature, sinon (semaine) celles des mois qui la couvrent, sinon l'envoi. */
type SigRow = { period: string; start: string; end: string | null; hash: string; signedAt: Date };
type ReqRow = { sentAt: Date };

/**
 * Signatures et demandes d'envoi de plusieurs salariés pour une période, en 2 lectures (v0.572) : avant, 2 lectures par
 * salarié l'une après l'autre (40 pour 20 salariés) à chaque ouverture du planning.
 */
async function signatureRows(
  ctx: AccessContext,
  employeeIds: readonly string[],
  period: SignPeriod,
  start: string,
  end: string,
  dbx: DB,
): Promise<{ sigs: Map<string, SigRow[]>; reqs: Map<string, ReqRow[]> }> {
  const P = schema.planningSignatures,
    R = schema.planningSignatureRequests;
  const sigs = new Map<string, SigRow[]>(),
    reqs = new Map<string, ReqRow[]>();
  if (!employeeIds.length) return { sigs, reqs };
  const months = period === "semaine" ? [...new Set([start.slice(0, 7), end.slice(0, 7)])].map((m) => `${m}-01`) : [];
  const [sigRows, reqRows] = await Promise.all([
    dbx
      .select({
        employeeId: P.employeeId,
        period: P.period,
        start: P.weekStart,
        end: P.periodEnd,
        hash: P.contentHash,
        signedAt: P.signedAt,
      })
      .from(P)
      .where(
        and(
          eq(P.organizationId, ctx.organizationId),
          inArray(P.employeeId, [...employeeIds]),
          or(
            and(eq(P.period, period), eq(P.weekStart, start)),
            ...(months.length ? [and(eq(P.period, "mois"), inArray(P.weekStart, months))] : []),
          ),
        ),
      ),
    dbx
      .select({ employeeId: R.employeeId, sentAt: R.sentAt })
      .from(R)
      .where(
        and(
          eq(R.organizationId, ctx.organizationId),
          inArray(R.employeeId, [...employeeIds]),
          or(
            and(eq(R.period, period), eq(R.periodStart, start)),
            ...(months.length ? [and(eq(R.period, "mois"), inArray(R.periodStart, months))] : []),
          ),
        ),
      ),
  ]);
  for (const { employeeId, ...r } of sigRows) sigs.set(employeeId, [...(sigs.get(employeeId) ?? []), r]);
  for (const { employeeId, ...r } of reqRows) reqs.set(employeeId, [...(reqs.get(employeeId) ?? []), r]);
  return { sigs, reqs };
}

async function stateFor(
  ctx: AccessContext,
  employeeId: string,
  period: SignPeriod,
  start: string,
  end: string,
  dbx: DB,
  contentOf: ContentOf = (id, a, b) => periodContent(dbx, ctx.organizationId, id, a, b),
  rows?: { sigs: Map<string, SigRow[]>; reqs: Map<string, ReqRow[]> },
): Promise<SignatureState> {
  const months = period === "semaine" ? [...new Set([start.slice(0, 7), end.slice(0, 7)])].map((m) => `${m}-01`) : [];
  const pre = rows ?? (await signatureRows(ctx, [employeeId], period, start, end, dbx));
  const sigs = pre.sigs.get(employeeId) ?? [];
  const reqs = pre.reqs.get(employeeId) ?? [];
  const fresh = async (s: { start: string; end: string | null; hash: string }) =>
    (await contentOf(employeeId, s.start, s.end ?? addDays(s.start, 6))).hash === s.hash;
  const own = sigs.find((s) => s.period === period && s.start === start);
  if (own && (await fresh(own))) return { status: "signe", signedAt: own.signedAt, sentAt: null, via: period };
  if (months.length) {
    const ms = months.map((m) => sigs.find((s) => s.period === "mois" && s.start === m));
    if (ms.every(Boolean)) {
      let ok = true;
      for (const m of ms) if (!(await fresh(m!))) ok = false;
      if (ok)
        return {
          status: "signe",
          signedAt: ms.reduce((a, m) => (m!.signedAt > a ? m!.signedAt : a), ms[0]!.signedAt),
          sentAt: null,
          via: "mois",
        };
    }
  }
  const sentAt = reqs.reduce<Date | null>((a, r) => (!a || r.sentAt > a ? r.sentAt : a), null);
  // « À re-signer » seulement si une signature ne correspond plus au planning. Une semaine à cheval sur deux mois dont un seul
  // est signé, sans changement, attend simplement l'autre signature (C02-065).
  for (const s of sigs) if (!(await fresh(s))) return { status: "a_resigner", signedAt: s.signedAt, sentAt, via: null };
  return { status: sentAt ? "envoye" : "non_envoye", signedAt: null, sentAt, via: null };
}

/** État des signatures de la semaine affichée, par salarié qui y travaille (planning). */
export async function weekSignatures(
  ctx: AccessContext,
  establishmentId: string,
  monday: string,
  dbx: DB = defaultDb,
): Promise<Map<string, SignatureState>> {
  assertPermission(ctx, "team.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const out = new Map<string, SignatureState>();
  if (!isCalendarDay(monday)) return out;
  const { start, end } = periodBounds("semaine", monday);
  const people = await periodEmployees(ctx, establishmentId, start, end, dbx);
  const { from, to } = coveringRange(start, end);
  const contentOf = await contentLoader(
    dbx,
    ctx.organizationId,
    people.map((e) => e.id),
    from,
    to,
  );
  const rows = await signatureRows(
    ctx,
    people.map((e) => e.id),
    "semaine",
    start,
    end,
    dbx,
  );
  for (const e of people) out.set(e.id, await stateFor(ctx, e.id, "semaine", start, end, dbx, contentOf, rows));
  return out;
}

/**
 * Signature du mois par salarié (v0.323, demande de Jonas du 11/12 : preuve des présences signées pour un contrôle URSSAF,
 * dernière colonne de l'export du mois). « signe » : le mois signé tel quel, ou chaque semaine du mois où il a travaillé ou
 * été absent signée et à jour ; « partiel » : une partie de ces semaines ; « a_resigner » : signé puis planning modifié ;
 * « non_signe » : rien de signé ; « aucun » : aucune journée au planning ce mois-ci. `png` : la signature apposée la plus récente.
 */
export type MonthSignatureStatus = "signe" | "partiel" | "a_resigner" | "non_signe" | "aucun";
export interface MonthSignature {
  status: MonthSignatureStatus;
  png: Uint8Array | null;
  signedAt: Date | null;
  weeksSigned: number;
  weeksTotal: number;
  periods: { label: string; signedAt: Date }[];
}
export async function monthSignatures(
  ctx: AccessContext,
  employeeIds: readonly string[],
  month: string,
  dbx: DB = defaultDb,
): Promise<Map<string, MonthSignature>> {
  assertPermission(ctx, "team.view");
  const out = new Map<string, MonthSignature>();
  if (!/^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/.test(month) || !employeeIds.length) return out;
  const { start, end } = periodBounds("mois", `${month}-01`);
  const mondays: string[] = [];
  for (let d = mondayOf(start); d <= end; d = addDays(d, 7)) mondays.push(d);
  const P = schema.planningSignatures;
  const sigs = await dbx
    .select({
      employeeId: P.employeeId,
      period: P.period,
      start: P.weekStart,
      end: P.periodEnd,
      hash: P.contentHash,
      png: P.signaturePng,
      signedAt: P.signedAt,
    })
    .from(P)
    .where(
      and(
        eq(P.organizationId, ctx.organizationId),
        inArray(P.employeeId, [...employeeIds]),
        or(
          and(eq(P.period, "mois"), eq(P.weekStart, start)),
          and(eq(P.period, "semaine"), inArray(P.weekStart, mondays)),
        ),
      ),
    );
  const contentOf = await contentLoader(
    dbx,
    ctx.organizationId,
    employeeIds,
    mondays[0]! < start ? mondays[0]! : start,
    addDays(mondays.at(-1)!, 6) > end ? addDays(mondays.at(-1)!, 6) : end,
  );
  for (const id of employeeIds) {
    const mine = sigs.filter((x) => x.employeeId === id);
    const monthSig = mine.find((x) => x.period === "mois");
    const content = await contentOf(id, start, end);
    if (!content.days.length) {
      out.set(id, { status: "aucun", png: null, signedAt: null, weeksSigned: 0, weeksTotal: 0, periods: [] });
      continue;
    }
    if (monthSig && monthSig.hash === content.hash) {
      out.set(id, {
        status: "signe",
        png: new Uint8Array(monthSig.png),
        signedAt: monthSig.signedAt,
        weeksSigned: mondays.length,
        weeksTotal: mondays.length,
        periods: [{ label: periodLabel("mois", start, end), signedAt: monthSig.signedAt }],
      });
      continue;
    }
    let total = 0,
      stale = !!monthSig;
    const fresh: typeof mine = [];
    for (const m of mondays) {
      // Semaine sans aucune journée au planning ce mois-ci : rien à signer.
      if (!content.days.some((d) => d >= m && d <= addDays(m, 6))) continue;
      total++;
      const w = mine.find((x) => x.period === "semaine" && x.start === m);
      if (!w) continue;
      if ((await contentOf(id, m, addDays(m, 6))).hash === w.hash) fresh.push(w);
      else stale = true;
    }
    const latest = fresh.reduce<(typeof fresh)[number] | null>((a, x) => (!a || x.signedAt > a.signedAt ? x : a), null);
    const status: MonthSignatureStatus =
      fresh.length === total ? "signe" : fresh.length ? "partiel" : stale ? "a_resigner" : "non_signe";
    out.set(id, {
      status,
      png: latest ? new Uint8Array(latest.png) : null,
      signedAt: latest?.signedAt ?? null,
      weeksSigned: fresh.length,
      weeksTotal: total,
      periods: fresh
        .sort((a, b) => (a.start < b.start ? -1 : 1))
        .map((x) => ({ label: periodLabel("semaine", x.start, x.end ?? addDays(x.start, 6)), signedAt: x.signedAt })),
    });
  }
  return out;
}

export interface SignatureCandidate {
  id: string;
  name: string;
  email: string | null;
  canSign: boolean;
  reason: string | null;
  state: SignatureState;
}

/** Salariés à qui envoyer une période : qui a travaillé, qui a un accès « Mon planning », où en est sa signature. */
export async function signatureCandidates(
  ctx: AccessContext,
  establishmentId: string,
  periodIn: string,
  anyDate: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const period = asPeriod(periodIn);
  const { start, end } = periodBounds(period, anyDate);
  const candidates: SignatureCandidate[] = [];
  const people = await periodEmployees(ctx, establishmentId, start, end, dbx);
  const range = coveringRange(start, end);
  const contentOf = await contentLoader(
    dbx,
    ctx.organizationId,
    people.map((e) => e.id),
    range.from,
    range.to,
  );
  const rows = await signatureRows(
    ctx,
    people.map((e) => e.id),
    period,
    start,
    end,
    dbx,
  );
  const reachable = await employeesWithAccess(
    ctx.organizationId,
    people.map((e) => e.id),
    dbx,
  );
  for (const e of people) {
    const reason = e.archivedAt
      ? "salarié sorti"
      : !e.userId
        ? "accès à Mon espace pas encore ouvert"
        : !reachable.has(e.id)
          ? "son accès n'ouvre pas Mon planning"
          : null;
    candidates.push({
      id: e.id,
      name: `${e.firstName} ${e.lastName}`.trim(),
      email: e.email ?? null,
      canSign: !reason,
      reason,
      state: await stateFor(ctx, e.id, period, start, end, dbx, contentOf, rows),
    });
  }
  return { period, start, end, label: periodLabel(period, start, end), candidates };
}

/**
 * Envoie la période à signer aux salariés choisis (ou la renvoie : relance). Chacun reçoit une notification avec un
 * e-mail et le lien vers « Mon planning ». Les salariés déjà signés (à jour) ou sans accès sont ignorés.
 */
export async function sendForSignature(
  ctx: AccessContext,
  establishmentId: string,
  periodIn: string,
  anyDate: string,
  employeeIds: string[],
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  const { period, start, end, label, candidates } = await signatureCandidates(
    ctx,
    establishmentId,
    periodIn,
    anyDate,
    dbx,
  );
  const wanted = new Set(employeeIds);
  const targets = candidates.filter((c) => wanted.has(c.id) && c.canSign && c.state.status !== "signe");
  if (!targets.length)
    throw new PlanningSignatureError(
      "Aucun salarié à qui envoyer : choisissez au moins un salarié qui n'a pas encore signé.",
    );
  const emps = await dbx
    .select({
      id: schema.employees.id,
      userId: schema.employees.userId,
      firstName: schema.employees.firstName,
      lastName: schema.employees.lastName,
    })
    .from(schema.employees)
    .where(
      and(
        eq(schema.employees.organizationId, ctx.organizationId),
        inArray(
          schema.employees.id,
          targets.map((t) => t.id),
        ),
      ),
    );
  const R = schema.planningSignatureRequests;
  const href = `/mon-planning/signer?periode=${period}&debut=${start}`;
  /** Ni e-mail ni téléphone : ils ne le verront qu'en ouvrant Mon planning (C16-232). */
  const silent: string[] = [];
  await dbx.transaction(async (tx) => {
    for (const e of emps) {
      await tx
        .insert(R)
        .values({
          organizationId: ctx.organizationId,
          establishmentId,
          employeeId: e.id,
          period,
          periodStart: start,
          periodEnd: end,
          sentBy: ctx.userId,
        })
        .onConflictDoUpdate({
          target: [R.employeeId, R.period, R.periodStart],
          set: { sentAt: new Date(), sends: sql`${R.sends} + 1`, sentBy: ctx.userId, establishmentId },
        });
      // Relance : elle remplace la demande encore non lue, au lieu de compter deux plannings à signer (C16-204).
      await settleNotifications(tx, ctx.organizationId, { kinds: ["planning"], href, userIds: [e.userId!] });
      const r = await dispatchNotification(tx, ctx.organizationId, [e.userId!], {
        category: "planning",
        title: `Planning à signer : ${label}`,
        body: "Vérifiez vos horaires et signez en un clic dans Mon planning.",
        href,
        email: ({ cfg }) => ({
          subject: `Votre planning à signer : ${label}`,
          text: `Bonjour ${e.firstName},\n\nMerci de vérifier vos horaires (${label}) et de les signer dans votre application Mon planning :\n${cfg.appUrl}${href}\n\n${cfg.senderName}`,
        }),
      });
      if (!r.email && !r.push && !r.repeated) silent.push(`${e.firstName} ${e.lastName}`.trim());
    }
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "planning.signature_request",
      entityType: "establishment",
      entityId: establishmentId,
      after: { period, start, end, employees: emps.map((e) => e.id) },
    });
  });
  return { sent: emps.length, label, silent };
}

/**
 * Journal de preuve des signatures de planning d'un salarié : période, date, compte, IP, appareil, empreinte. L'adresse de
 * connexion et l'appareil personnel ne servent qu'à prouver : ils sont réservés à ceux qui tiennent les dossiers (C02-133).
 */
export async function signatureLog(ctx: AccessContext, employeeId: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.view");
  // Adresse e-mail, IP et appareil : seulement pour les salariés d'un établissement accessible.
  const [e] = await dbx
    .select({ est: schema.employees.establishmentId })
    .from(schema.employees)
    .where(and(eq(schema.employees.id, employeeId), eq(schema.employees.organizationId, ctx.organizationId)));
  if (!e || !canAccessEstablishment(ctx, e.est)) return [];
  const P = schema.planningSignatures;
  const rows = await dbx
    .select({
      period: P.period,
      start: P.weekStart,
      end: P.periodEnd,
      signedAt: P.signedAt,
      ip: P.ip,
      userAgent: P.userAgent,
      hash: P.contentHash,
      account: schema.users.email,
    })
    .from(P)
    .leftJoin(schema.users, eq(schema.users.id, P.userId))
    .where(and(eq(P.organizationId, ctx.organizationId), eq(P.employeeId, employeeId)))
    .orderBy(desc(P.signedAt))
    .limit(60);
  const proof = seesCivilStatus(ctx);
  return rows.map((r) => ({
    ...r,
    ...(proof ? {} : { ip: null, userAgent: null, account: null }),
    label: periodLabel(r.period as SignPeriod, r.start, r.end ?? addDays(r.start, 6)),
  }));
}

/* ──────────────── Envoi automatique (v0.322, demande du porteur du 11/12) ──────────────── */

export type SignatureAuto = SignPeriod | null;

/** Réglage d'envoi automatique de l'établissement : chaque semaine, chaque mois, ou à la main. */
export async function signatureAutoSetting(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
): Promise<SignatureAuto> {
  assertPermission(ctx, "team.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const [e] = await dbx
    .select({ auto: schema.establishments.planningSignatureAuto })
    .from(schema.establishments)
    .where(
      and(eq(schema.establishments.id, establishmentId), eq(schema.establishments.organizationId, ctx.organizationId)),
    );
  return e?.auto === "semaine" || e?.auto === "mois" ? e.auto : null;
}

/** Période due à une date : la semaine terminée (lundi dernier) ou le mois précédent. */
export function duePeriodStart(mode: SignPeriod, today: string) {
  return mode === "semaine"
    ? addDays(mondayOf(today), -7)
    : periodBounds("mois", addDays(`${today.slice(0, 7)}-01`, -1)).start;
}

/**
 * Active (semaine ou mois) ou coupe l'envoi automatique. La période déjà terminée au moment du réglage n'est pas envoyée
 * d'office (le bouton « Envoyer » le fait) : le premier envoi automatique part au prochain lundi, ou au prochain 1er du mois.
 */
export async function setSignatureAuto(
  ctx: AccessContext,
  establishmentId: string,
  modeIn: string,
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  const mode: SignatureAuto = modeIn === "" || modeIn === "aucun" ? null : asPeriod(modeIn);
  if (!isCalendarDay(today))
    throw new PlanningSignatureError("Date incomplète : choisissez le jour, le mois et l'année.");
  const before = await signatureAutoSetting(ctx, establishmentId, dbx);
  // « Enregistrer » sans rien changer un lundi avant 9 h marquait la semaine passée comme déjà envoyée : elle ne partait
  // jamais (C07-094).
  if (mode === before) return mode;
  await dbx.transaction(async (tx) => {
    await tx
      .update(schema.establishments)
      .set({ planningSignatureAuto: mode, planningSignatureAutoLast: mode ? duePeriodStart(mode, today) : null })
      .where(
        and(
          eq(schema.establishments.id, establishmentId),
          eq(schema.establishments.organizationId, ctx.organizationId),
        ),
      );
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "planning.signature_auto",
      entityType: "establishment",
      entityId: establishmentId,
      before: { mode: before },
      after: { mode },
    });
  });
  return mode;
}

const parisDay = (now: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(now);
const parisHour = (now: Date) =>
  Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", hour: "2-digit", hourCycle: "h23" }).format(now));
export const SIGNATURE_AUTO_HOUR = 9;

/**
 * Passe du planificateur : à partir de 9 h (Paris), chaque établissement réglé reçoit l'envoi de la période terminée
 * (lundi : la semaine passée ; le 1er : le mois passé), au nom d'une personne qui gère le planning. Ne sont relancés ni
 * les salariés qui ont déjà signé, ni ceux à qui la période a déjà été envoyée. Une période n'est traitée qu'une fois.
 * Organisations de démonstration exclues.
 */
export async function runPlanningSignatureAuto(
  now = new Date(),
  dbx: DB = defaultDb,
): Promise<{ sent: number; establishments: number }> {
  if (parisHour(now) < SIGNATURE_AUTO_HOUR) return { sent: 0, establishments: 0 };
  const today = parisDay(now);
  const E = schema.establishments;
  const ests = await dbx
    .select({
      id: E.id,
      organizationId: E.organizationId,
      mode: E.planningSignatureAuto,
      last: E.planningSignatureAutoLast,
    })
    .from(E)
    .innerJoin(schema.organizations, eq(schema.organizations.id, E.organizationId))
    .where(
      and(
        eq(schema.organizations.isDemo, false),
        // Accès arrêté ou société suspendue : personne ne serait prévenu, et ce serait pourtant noté comme fait (C16-161).
        moduleOuvert(E.organizationId, "rh"),
        isNotNull(E.planningSignatureAuto),
      ),
    );
  let sent = 0,
    done = 0;
  const suite = chacun("plannings à signer");
  const one = async (e: (typeof ests)[number]) => {
    const mode = e.mode === "mois" ? "mois" : "semaine";
    const start = duePeriodStart(mode, today);
    if (e.last && e.last >= start) return;
    let ctx: AccessContext | null = null;
    for (const u of await membersWith(dbx, e.organizationId, "team.manage", e.id)) {
      const c = await loadAccessContext(u, e.organizationId, dbx);
      if (c && hasPermission(c, "team.manage") && canAccessEstablishment(c, e.id)) {
        ctx = c;
        break;
      }
    }
    if (!ctx) return;
    try {
      const { candidates } = await signatureCandidates(ctx, e.id, mode, start, dbx);
      const ids = candidates
        .filter((c) => c.canSign && (c.state.status === "non_envoye" || c.state.status === "a_resigner"))
        .map((c) => c.id);
      if (ids.length) sent += (await sendForSignature(ctx, e.id, mode, start, ids, dbx)).sent;
    } catch (err) {
      if (!(err instanceof PlanningSignatureError)) throw err;
    }
    await dbx.update(E).set({ planningSignatureAutoLast: start }).where(eq(E.id, e.id));
    done += 1;
  };
  // Une erreur dans un restaurant n'arrête plus l'envoi des suivants (C02-066).
  for (const e of ests) await suite.essayer(`établissement ${e.id}`, () => one(e));
  suite.conclure();
  return { sent, establishments: done };
}
