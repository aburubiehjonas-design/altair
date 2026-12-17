/**
 * Vue globale du compte ALTAIR, module par module (v0.330, demande du porteur 11/12/2026 : « le compte ALTAIR admin […]
 * contrôle tout et voit tout ; pas besoin d'avoir un planning ou la section d'ajout salarié, mais il voit toutes les
 * catégories avec la totalité de tous dans chaque catégorie »).
 *
 * HACCP, RH & Planning et Marketing de TOUS les comptes clients, en LECTURE SEULE (les Achats ont leur supervision depuis
 * v0.242, `platform-supervision.ts`). Accès relu en base à chaque appel : super-administrateur (tous les comptes) ou membre
 * du pôle du module (clients ayant ce module, et seulement ceux qui lui sont confiés). Aucune donnée sensible de salarié
 * (sécurité sociale, IBAN, santé, titres de séjour) : nom, équipe, poste, contrat.
 */
import { and, asc, desc, eq, gte, inArray, isNull, lt, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { addDays, weekDates, workedMinutes } from "@/lib/team/planning";
import {
  PlatformAccessError,
  assertPlatformAccess,
  clientInScope,
  type PlatformAccess,
  type PlatformPole,
} from "@/lib/services/platform/platform";
import type { SupervisionFilters, SupervisionPlace } from "@/lib/services/platform/platform-supervision";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

async function accessFor(adminId: string, pole: PlatformPole, dbx: DB): Promise<PlatformAccess> {
  const access = await assertPlatformAccess(adminId, dbx);
  if (!(access.admin || access.poles.includes(pole))) throw new PlatformAccessError();
  return access.admin ? access : { admin: false, poles: [pole], clients: access.clients ?? null };
}

/** Clients du module visibles par ce compte et leurs établissements (filtre « Établissement »). */
async function placesUnscoped(adminId: string, pole: PlatformPole, dbx: DB = defaultDb): Promise<SupervisionPlace[]> {
  const access = await accessFor(adminId, pole, dbx);
  const o = schema.organizations;
  const orgs = (
    await dbx
      .select({ id: o.id, name: o.name, packs: o.modulePacks, isTest: o.isTest, isDemo: o.isDemo })
      .from(o)
      .where(isNull(o.deletedAt))
  ).filter((r) => access.admin || (!r.isTest && !r.isDemo && clientInScope(access, r.packs, r.id)));
  if (!orgs.length) return [];
  const e = schema.establishments;
  const ests = await dbx
    .select({ id: e.id, name: e.name, organizationId: e.organizationId })
    .from(e)
    .where(
      inArray(
        e.organizationId,
        orgs.map((x) => x.id),
      ),
    )
    .orderBy(asc(e.name));
  return orgs
    .map((x) => ({
      organizationId: x.id,
      organizationName: x.name,
      establishments: ests.filter((y) => y.organizationId === x.id).map(({ id, name }) => ({ id, name })),
    }))
    .sort((a, b) => a.organizationName.localeCompare(b.organizationName, "fr"));
}

/** Établissements retenus après filtre (client ou établissement choisi), avec le nom de leur client. */
function pickEstablishments(places: SupervisionPlace[], f: SupervisionFilters) {
  const out: { id: string; name: string; organizationId: string; organizationName: string }[] = [];
  for (const p of places) {
    if (f.organizationId && p.organizationId !== f.organizationId) continue;
    for (const e of p.establishments) {
      if (f.establishmentId && e.id !== f.establishmentId) continue;
      out.push({ ...e, organizationId: p.organizationId, organizationName: p.organizationName });
    }
  }
  return out;
}

const ids = (xs: { id: string }[]) => xs.map((x) => x.id);

/* ─────────────────────────────── HACCP ─────────────────────────────── */

export type HaccpOverviewRow = {
  establishmentId: string;
  establishmentName: string;
  organizationId: string;
  organizationName: string;
  readings: number;
  nonConform: number;
  lastReadingAt: Date | null;
  cleanings: number;
  receptions: number;
  refused: number;
  openActions: number;
};

/** Une ligne par établissement : relevés, nettoyages et réceptions des 7 derniers jours, actions correctives ouvertes. */
async function haccpOverviewUnscoped(
  adminId: string,
  f: SupervisionFilters = {},
  now = new Date(),
  dbx: DB = defaultDb,
): Promise<HaccpOverviewRow[]> {
  const ests = pickEstablishments(await placesUnscoped(adminId, "haccp", dbx), f);
  if (!ests.length) return [];
  const since = new Date(now.getTime() - 7 * 86_400_000);
  const estIds = ids(ests);
  const t = schema.temperatureReadings,
    c = schema.cleaningRecords,
    r = schema.receptionControls,
    a = schema.haccpCorrectiveActions;
  const [readings, cleanings, receptions, actions] = await Promise.all([
    dbx
      .select({
        est: t.establishmentId,
        n: sql<number>`count(*)::int`,
        bad: sql<number>`count(*) filter (where not ${t.conform})::int`,
        last: sql<Date | null>`max(${t.readAt})`,
      })
      .from(t)
      .where(and(inArray(t.establishmentId, estIds), gte(t.readAt, since), isNull(t.cancelledAt)))
      .groupBy(t.establishmentId),
    dbx
      .select({ est: c.establishmentId, n: sql<number>`count(*)::int` })
      .from(c)
      .where(and(inArray(c.establishmentId, estIds), gte(c.doneAt, since), isNull(c.cancelledAt)))
      .groupBy(c.establishmentId),
    dbx
      .select({
        est: r.establishmentId,
        n: sql<number>`count(*)::int`,
        refused: sql<number>`count(*) filter (where ${r.decision} = 'refuse')::int`,
      })
      .from(r)
      .where(and(inArray(r.establishmentId, estIds), gte(r.receivedAt, since), isNull(r.cancelledAt)))
      .groupBy(r.establishmentId),
    dbx
      .select({ est: a.establishmentId, n: sql<number>`count(*)::int` })
      .from(a)
      .where(and(inArray(a.establishmentId, estIds), isNull(a.closedAt)))
      .groupBy(a.establishmentId),
  ]);
  const by = <T extends { est: string }>(rows: T[]) => new Map(rows.map((x) => [x.est, x]));
  const R = by(readings),
    C = by(cleanings),
    P = by(receptions),
    A = by(actions);
  return ests.map((e) => {
    const last = R.get(e.id)?.last;
    return {
      establishmentId: e.id,
      establishmentName: e.name,
      organizationId: e.organizationId,
      organizationName: e.organizationName,
      readings: R.get(e.id)?.n ?? 0,
      nonConform: R.get(e.id)?.bad ?? 0,
      lastReadingAt: last ? new Date(last) : null,
      cleanings: C.get(e.id)?.n ?? 0,
      receptions: P.get(e.id)?.n ?? 0,
      refused: P.get(e.id)?.refused ?? 0,
      openActions: A.get(e.id)?.n ?? 0,
    };
  });
}

export type PlatformReading = {
  id: string;
  organizationName: string;
  establishmentName: string;
  equipmentName: string;
  readAt: Date;
  temperature: string;
  tempMin: string | null;
  tempMax: string | null;
  conform: boolean;
  correctiveAction: string | null;
  sensor: boolean;
};

/** Relevés de température (500 derniers), « etat=non » : seulement les non conformes. */
async function listReadingsUnscoped(
  adminId: string,
  f: SupervisionFilters = {},
  dbx: DB = defaultDb,
): Promise<PlatformReading[]> {
  const ests = pickEstablishments(await placesUnscoped(adminId, "haccp", dbx), f);
  if (!ests.length) return [];
  const t = schema.temperatureReadings,
    q = schema.equipment;
  const conds = [inArray(t.establishmentId, ids(ests)), isNull(t.cancelledAt)];
  if (f.status === "non") conds.push(eq(t.conform, false));
  if (f.status === "oui") conds.push(eq(t.conform, true));
  const rows = await dbx
    .select({
      id: t.id,
      est: t.establishmentId,
      equipmentName: q.name,
      readAt: t.readAt,
      temperature: t.temperature,
      tempMin: t.tempMin,
      tempMax: t.tempMax,
      conform: t.conform,
      correctiveAction: t.correctiveAction,
      sensorId: t.sensorId,
    })
    .from(t)
    .innerJoin(q, eq(q.id, t.equipmentId))
    .where(and(...conds))
    .orderBy(desc(t.readAt))
    .limit(500);
  const E = new Map(ests.map((e) => [e.id, e]));
  return rows.map(({ est, sensorId, ...x }) => ({
    ...x,
    organizationName: E.get(est)?.organizationName ?? "—",
    establishmentName: E.get(est)?.name ?? "—",
    sensor: !!sensorId,
  }));
}

export type PlatformCorrectiveAction = {
  id: string;
  organizationName: string;
  establishmentName: string;
  source: string;
  title: string;
  detail: string | null;
  detectedAt: Date;
  actionTaken: string | null;
  closedAt: Date | null;
};

/** Actions correctives HACCP ; « etat=ouvertes » (défaut des pages) ou « fermees ». */
async function listCorrectiveActionsUnscoped(
  adminId: string,
  f: SupervisionFilters = {},
  dbx: DB = defaultDb,
): Promise<PlatformCorrectiveAction[]> {
  const ests = pickEstablishments(await placesUnscoped(adminId, "haccp", dbx), f);
  if (!ests.length) return [];
  const a = schema.haccpCorrectiveActions;
  const conds = [inArray(a.establishmentId, ids(ests))];
  if (f.status === "ouvertes") conds.push(isNull(a.closedAt));
  if (f.status === "fermees") conds.push(sql`${a.closedAt} is not null`);
  const rows = await dbx
    .select({
      id: a.id,
      est: a.establishmentId,
      source: a.source,
      title: a.title,
      detail: a.detail,
      detectedAt: a.detectedAt,
      actionTaken: a.actionTaken,
      closedAt: a.closedAt,
    })
    .from(a)
    .where(and(...conds))
    .orderBy(desc(a.detectedAt))
    .limit(500);
  const E = new Map(ests.map((e) => [e.id, e]));
  return rows.map(({ est, ...x }) => ({
    ...x,
    organizationName: E.get(est)?.organizationName ?? "—",
    establishmentName: E.get(est)?.name ?? "—",
  }));
}

/* ─────────────────────────── RH & Planning ─────────────────────────── */

export type PlatformEmployee = {
  id: string;
  organizationName: string;
  establishmentName: string;
  name: string;
  team: string;
  position: string | null;
  contractKind: string | null;
  weeklyHours: string | null;
  startDate: string | null;
  endDate: string | null;
  hasAccount: boolean;
};

/** Salariés présents (non archivés) de tous les établissements, avec leur contrat en cours (le plus récent commencé). */
async function listEmployeesUnscoped(
  adminId: string,
  f: SupervisionFilters = {},
  today = new Date().toISOString().slice(0, 10),
  dbx: DB = defaultDb,
): Promise<PlatformEmployee[]> {
  const ests = pickEstablishments(await placesUnscoped(adminId, "rh", dbx), f);
  if (!ests.length) return [];
  const e = schema.employees;
  const rows = await dbx
    .select({
      id: e.id,
      est: e.establishmentId,
      firstName: e.firstName,
      lastName: e.lastName,
      team: e.team,
      userId: e.userId,
    })
    .from(e)
    .where(and(inArray(e.establishmentId, ids(ests)), isNull(e.archivedAt)))
    .orderBy(asc(sql`lower(${e.lastName})`), asc(sql`lower(${e.firstName})`))
    .limit(2000);
  if (!rows.length) return [];
  const k = schema.employeeContracts;
  const contracts = await dbx
    .select({
      employeeId: k.employeeId,
      kind: k.kind,
      position: k.position,
      weeklyHours: k.weeklyHours,
      startDate: k.startDate,
      endDate: k.endDate,
    })
    .from(k)
    .where(
      and(
        inArray(
          k.employeeId,
          rows.map((r) => r.id),
        ),
        sql`${k.startDate} <= ${today}`,
      ),
    )
    .orderBy(desc(k.startDate), desc(k.createdAt));
  const current = new Map<string, (typeof contracts)[number]>();
  for (const c of contracts) if (!current.has(c.employeeId)) current.set(c.employeeId, c);
  const E = new Map(ests.map((x) => [x.id, x]));
  return rows.map((r) => {
    const c = current.get(r.id);
    return {
      id: r.id,
      organizationName: E.get(r.est)?.organizationName ?? "—",
      establishmentName: E.get(r.est)?.name ?? "—",
      name: `${r.firstName} ${r.lastName}`.trim(),
      team: r.team,
      position: c?.position ?? null,
      contractKind: c?.kind ?? null,
      weeklyHours: c?.weeklyHours ?? null,
      startDate: c?.startDate ?? null,
      endDate: c?.endDate ?? null,
      hasAccount: !!r.userId,
    };
  });
}

export type PlanningCell = { shifts: { start: string; end: string; tag: string | null }[]; absence: string | null };
export type PlanningRow = {
  employeeId: string | null;
  name: string;
  team: string;
  days: PlanningCell[];
  minutes: number;
};
export type PlatformPlanning = {
  establishmentId: string;
  establishmentName: string;
  organizationName: string;
  rows: PlanningRow[];
  minutes: number;
};

/** Plannings de la semaine (lundi donné) : par établissement, une ligne par salarié qui a un shift ou une absence. */
async function weekPlanningsUnscoped(
  adminId: string,
  monday: string,
  f: SupervisionFilters = {},
  dbx: DB = defaultDb,
): Promise<PlatformPlanning[]> {
  if (!isoDate.safeParse(monday).success) return [];
  const ests = pickEstablishments(await placesUnscoped(adminId, "rh", dbx), f);
  if (!ests.length) return [];
  const days = weekDates(monday),
    end = addDays(monday, 7);
  const s = schema.shifts,
    e = schema.employees,
    ab = schema.planningAbsences;
  const shifts = await dbx
    .select({
      est: s.establishmentId,
      employeeId: s.employeeId,
      first: e.firstName,
      last: e.lastName,
      empTeam: e.team,
      team: s.team,
      date: s.date,
      startTime: s.startTime,
      endTime: s.endTime,
      breakMinutes: s.breakMinutes,
      tag: s.tag,
    })
    .from(s)
    .leftJoin(e, eq(e.id, s.employeeId))
    .where(and(inArray(s.establishmentId, ids(ests)), gte(s.date, monday), lt(s.date, end)))
    .orderBy(asc(s.date), asc(s.startTime));
  const absences = await dbx
    .select({
      est: e.establishmentId,
      employeeId: ab.employeeId,
      first: e.firstName,
      last: e.lastName,
      team: e.team,
      date: ab.date,
      kind: ab.kind,
    })
    .from(ab)
    .innerJoin(e, eq(e.id, ab.employeeId))
    .where(and(inArray(e.establishmentId, ids(ests)), gte(ab.date, monday), lt(ab.date, end)));
  const out: PlatformPlanning[] = [];
  for (const est of ests) {
    const rows = new Map<string, PlanningRow>();
    const row = (key: string, employeeId: string | null, name: string, team: string) => {
      let r = rows.get(key);
      if (!r) {
        r = { employeeId, name, team, days: days.map(() => ({ shifts: [], absence: null })), minutes: 0 };
        rows.set(key, r);
      }
      return r;
    };
    for (const x of shifts.filter((y) => y.est === est.id)) {
      const r = x.employeeId
        ? row(x.employeeId, x.employeeId, `${x.first ?? ""} ${x.last ?? ""}`.trim(), x.empTeam ?? x.team)
        : row(`libre:${x.team}`, null, "Non attribué", x.team);
      const i = days.indexOf(x.date);
      if (i < 0) continue;
      r.days[i]!.shifts.push({ start: x.startTime, end: x.endTime, tag: x.tag });
      r.minutes += workedMinutes(x);
    }
    for (const x of absences.filter((y) => y.est === est.id)) {
      const i = days.indexOf(x.date);
      if (i >= 0) row(x.employeeId, x.employeeId, `${x.first} ${x.last}`.trim(), x.team).days[i]!.absence = x.kind;
    }
    const list = [...rows.values()].sort(
      (a, b) =>
        a.team.localeCompare(b.team, "fr") ||
        (a.employeeId ? 0 : 1) - (b.employeeId ? 0 : 1) ||
        a.name.localeCompare(b.name, "fr"),
    );
    out.push({
      establishmentId: est.id,
      establishmentName: est.name,
      organizationName: est.organizationName,
      rows: list,
      minutes: list.reduce((n, r) => n + r.minutes, 0),
    });
  }
  return out;
}

export type PlatformClockEvent = {
  id: string;
  organizationName: string;
  establishmentName: string;
  employeeName: string;
  kind: string;
  at: Date;
  source: string;
  status: string;
};

/** Pointages d'une journée de service (hors annulés). */
async function listClockEventsUnscoped(
  adminId: string,
  day: string,
  f: SupervisionFilters = {},
  dbx: DB = defaultDb,
): Promise<PlatformClockEvent[]> {
  if (!isoDate.safeParse(day).success) return [];
  const ests = pickEstablishments(await placesUnscoped(adminId, "rh", dbx), f);
  if (!ests.length) return [];
  const c = schema.clockEvents,
    e = schema.employees;
  const rows = await dbx
    .select({
      id: c.id,
      est: c.establishmentId,
      first: e.firstName,
      last: e.lastName,
      kind: c.kind,
      at: c.at,
      source: c.source,
      status: c.status,
    })
    .from(c)
    .innerJoin(e, eq(e.id, c.employeeId))
    .where(and(inArray(c.establishmentId, ids(ests)), eq(c.day, day), ne(c.status, "annule")))
    .orderBy(asc(c.at))
    .limit(2000);
  const E = new Map(ests.map((x) => [x.id, x]));
  return rows.map(({ est, first, last, ...x }) => ({
    ...x,
    employeeName: `${first} ${last}`.trim(),
    organizationName: E.get(est)?.organizationName ?? "—",
    establishmentName: E.get(est)?.name ?? "—",
  }));
}

/* ───────────────────────────── Marketing ───────────────────────────── */

export type MarketingOverviewRow = {
  establishmentId: string;
  establishmentName: string;
  organizationName: string;
  files: number;
  reviews: number;
  rating: string | null;
  unanswered: number;
  postsPublished: number;
  postsScheduled: number;
};

/** Une ligne par établissement : fichiers rangés (Mes fichiers), avis (note moyenne, sans réponse), posts Google. */
async function marketingOverviewUnscoped(
  adminId: string,
  f: SupervisionFilters = {},
  dbx: DB = defaultDb,
): Promise<MarketingOverviewRow[]> {
  const ests = pickEstablishments(await placesUnscoped(adminId, "marketing", dbx), f);
  if (!ests.length) return [];
  const estIds = ids(ests);
  const mf = schema.marketingFiles,
    rv = schema.reviews,
    gp = schema.googlePosts;
  const [files, reviews, posts] = await Promise.all([
    dbx
      .select({ est: mf.establishmentId, n: sql<number>`count(*)::int` })
      .from(mf)
      .where(and(inArray(mf.establishmentId, estIds), isNull(mf.archivedAt)))
      .groupBy(mf.establishmentId),
    // Note moyenne arrondie en base (texte) : jamais de flottant JavaScript.
    dbx
      .select({
        est: rv.establishmentId,
        n: sql<number>`count(*)::int`,
        rating: sql<string | null>`round(avg(${rv.rating}), 1)::text`,
        unanswered: sql<number>`count(*) filter (where ${rv.replyText} is null)::int`,
      })
      .from(rv)
      .where(inArray(rv.establishmentId, estIds))
      .groupBy(rv.establishmentId),
    dbx
      .select({
        est: gp.establishmentId,
        published: sql<number>`count(*) filter (where ${gp.status} = 'publie')::int`,
        scheduled: sql<number>`count(*) filter (where ${gp.status} = 'planifie')::int`,
      })
      .from(gp)
      .where(inArray(gp.establishmentId, estIds))
      .groupBy(gp.establishmentId),
  ]);
  const by = <T extends { est: string }>(rows: T[]) => new Map(rows.map((x) => [x.est, x]));
  const F = by(files),
    R = by(reviews),
    G = by(posts);
  return ests.map((e) => ({
    establishmentId: e.id,
    establishmentName: e.name,
    organizationName: e.organizationName,
    files: F.get(e.id)?.n ?? 0,
    reviews: R.get(e.id)?.n ?? 0,
    rating: R.get(e.id)?.rating ?? null,
    unanswered: R.get(e.id)?.unanswered ?? 0,
    postsPublished: G.get(e.id)?.published ?? 0,
    postsScheduled: G.get(e.id)?.scheduled ?? 0,
  }));
}

export type PlatformReview = {
  id: string;
  organizationName: string;
  establishmentName: string;
  source: string;
  reviewedOn: string;
  rating: number;
  author: string | null;
  text: string | null;
  replied: boolean;
};

/** Avis clients (300 derniers) ; « etat=sans-reponse » : seulement ceux sans réponse. */
async function listReviewsUnscoped(
  adminId: string,
  f: SupervisionFilters = {},
  dbx: DB = defaultDb,
): Promise<PlatformReview[]> {
  const ests = pickEstablishments(await placesUnscoped(adminId, "marketing", dbx), f);
  if (!ests.length) return [];
  const rv = schema.reviews;
  const conds = [inArray(rv.establishmentId, ids(ests))];
  if (f.status === "sans-reponse") conds.push(isNull(rv.replyText));
  const rows = await dbx
    .select({
      id: rv.id,
      est: rv.establishmentId,
      source: rv.source,
      reviewedOn: rv.reviewedOn,
      rating: rv.rating,
      author: rv.author,
      text: rv.text,
      reply: rv.replyText,
    })
    .from(rv)
    .where(and(...conds))
    .orderBy(desc(rv.reviewedOn), desc(rv.createdAt))
    .limit(300);
  const E = new Map(ests.map((x) => [x.id, x]));
  return rows.map(({ est, reply, ...x }) => ({
    ...x,
    replied: reply !== null,
    organizationName: E.get(est)?.organizationName ?? "—",
    establishmentName: E.get(est)?.name ?? "—",
  }));
}

/** Sans isolation (ADR-180) : lecture de toutes les organisations par la plateforme. */
export const listOversightPlaces = (...a: Parameters<typeof placesUnscoped>) =>
  withoutTenant(() => placesUnscoped(...a));
export const haccpOverview = (...a: Parameters<typeof haccpOverviewUnscoped>) =>
  withoutTenant(() => haccpOverviewUnscoped(...a));
export const listAllReadings = (...a: Parameters<typeof listReadingsUnscoped>) =>
  withoutTenant(() => listReadingsUnscoped(...a));
export const listAllCorrectiveActions = (...a: Parameters<typeof listCorrectiveActionsUnscoped>) =>
  withoutTenant(() => listCorrectiveActionsUnscoped(...a));
export const listAllEmployees = (...a: Parameters<typeof listEmployeesUnscoped>) =>
  withoutTenant(() => listEmployeesUnscoped(...a));
export const allWeekPlannings = (...a: Parameters<typeof weekPlanningsUnscoped>) =>
  withoutTenant(() => weekPlanningsUnscoped(...a));
export const listAllClockEvents = (...a: Parameters<typeof listClockEventsUnscoped>) =>
  withoutTenant(() => listClockEventsUnscoped(...a));
export const marketingOverview = (...a: Parameters<typeof marketingOverviewUnscoped>) =>
  withoutTenant(() => marketingOverviewUnscoped(...a));
export const listAllReviews = (...a: Parameters<typeof listReviewsUnscoped>) =>
  withoutTenant(() => listReviewsUnscoped(...a));
