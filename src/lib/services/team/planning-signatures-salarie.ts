import { myEmployee } from "@/lib/services/team/my-employee";
import { mustChangePassword, OWN_PASSWORD_REQUIRED } from "@/lib/services/team/own-password";
import { and, eq, desc, gte, inArray, not } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { expectedShift } from "@/lib/services/team/expected-shifts";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { initialsOf, parseDrawnSignature, cleanInitials, DrawnSignatureError } from "@/lib/documents/drawn-signature";
import { absenceLabel, addDays, fmtHours, workedMinutes } from "@/lib/team/planning";
import { aLieu } from "@/lib/format/lieu";
import { assertNotAssistance } from "@/lib/services/core/assistance-guard";
import { writeAudit } from "@/lib/services/core/audit";
import { recommenceSiDoublon } from "@/lib/db/deux-personnes";
import {
  PlanningSignatureError,
  type Meta,
  type SignPeriod,
  coveringRange,
  contentLoader,
  periodBounds,
  periodLabel,
  asPeriod,
  periodContent,
} from "@/lib/services/team/planning-signatures-commun";

async function me(ctx: AccessContext, dbx: DB) {
  assertPermission(ctx, "self.view");
  const e = await myEmployee(ctx, dbx);
  if (!e) throw new PlanningSignatureError("ALTAIR ne trouve pas votre fiche salarié. Demandez à votre responsable.");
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
  // Service dans un autre restaurant : son nom est écrit, on ne signe pas des heures sans savoir où (tour 192).
  const range = await content(e.id, from, to);
  const elsewhere = [...new Set(range.shifts.map((s) => s.establishmentId))].filter((x) => x !== e.establishmentId);
  const names = elsewhere.length
    ? await dbx
        .select({ id: schema.establishments.id, name: schema.establishments.name })
        .from(schema.establishments)
        .where(
          and(
            eq(schema.establishments.organizationId, ctx.organizationId),
            inArray(schema.establishments.id, elsewhere),
          ),
        )
    : [];
  const placeOf = (id: string) => {
    const name = names.find((n) => n.id === id)?.name;
    return name ? ` ${aLieu(name)}` : "";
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
        `${s.startTime.slice(0, 5)} – ${s.endTime.slice(0, 5)}${s.breakMinutes ? ` (pause ${s.breakMinutes} min)` : ""}${placeOf(s.establishmentId)}`,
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
