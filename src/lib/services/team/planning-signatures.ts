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
import { onLongLeave } from "@/lib/services/team/my-employee";
import { rangerParNom } from "@/lib/format/ordre";
import { seesCivilStatus } from "@/lib/services/team/team-commun";
import { and, eq, isNotNull, not, gte, lte, inArray, asc, or, sql, desc } from "drizzle-orm";
import { type DB, schema, db as defaultDb } from "@/lib/db/pool";
import { employeeTransfers, homeOn } from "@/lib/services/team/employee-homes";
import { shiftAfterLeaving, absenceWhileEmployed } from "@/lib/services/team/expected-shifts";
import { type AccessContext, assertPermission, canAccessEstablishment } from "@/lib/auth/permissions";
import { addDays, mondayOf } from "@/lib/team/planning";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { employeesWithAccess } from "@/lib/services/team/employee-commun";
import { settleNotifications, dispatchNotification } from "@/lib/services/core/notification-center";
import { isCalendarDay } from "@/lib/format/date-heure";
import {
  type SignPeriod,
  type ContentOf,
  periodContent,
  periodBounds,
  coveringRange,
  contentLoader,
  periodLabel,
  asPeriod,
  PlanningSignatureError,
} from "@/lib/services/team/planning-signatures-commun";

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
  /** Le blocage se règle dans l'onglet « Accès » de sa fiche. */
  accessToFix: boolean;
  reason: string | null;
  /** Sorti des effectifs : plus d'accès, son relevé d'heures se signe par e-mail (tour 189). */ left: boolean;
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
        ? "accès pas encore ouvert"
        : !reachable.has(e.id)
          ? "son accès n'ouvre pas Mon planning"
          : null;
    candidates.push({
      id: e.id,
      name: `${e.firstName} ${e.lastName}`.trim(),
      email: e.email ?? null,
      canSign: !reason,
      accessToFix: !!reason && !e.archivedAt,
      reason,
      left: !!e.archivedAt,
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
  opts: {
    /** Envoi automatique : la demande attend dans l'appli ceux qui sont en longue absence ce jour-là (tour 188). */ quietOn?: string;
  } = {},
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
  const onLeave = opts.quietOn
    ? await onLongLeave(
        ctx.organizationId,
        emps.map((e) => e.id),
        opts.quietOn,
        dbx,
      )
    : new Set<string>();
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
        bellOnly: onLeave.has(e.id) ? [e.userId!] : [],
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
