/**
 * Consultation du journal d'audit (TRA-003) : écran « Administration → Journal d'audit » et export CSV.
 * Droit « audit.view ». Lecture seule (le journal est en ajout seul, TRA-001).
 * Cloisonnement : un membre limité à certains établissements ne voit QUE les événements rattachés à l'un d'eux ; les
 * événements de l'organisation sans établissement (comptes, structure, réglages) sont réservés aux accès complets.
 * Les données personnelles sont déjà masquées à l'écriture (TRA-004).
 */
import { changements, type Changement } from "@/lib/compliance/journal-valeurs";
import { isCalendarDay } from "@/lib/format/date-heure";
import { and, asc, desc, eq, gte, inArray, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { anyUuid } from "@/lib/db/uuid-list";
import { assertPermission, canAccessEstablishment, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { todayParis } from "@/lib/web/scope";
import { csvJoin, csvLine } from "@/lib/reports/period";
import { souffleur } from "@/lib/web/souffleur";
import { FICHES_DU_RESTAURANT, maskPersonalData } from "@/lib/services/core/audit";
import { ACTIONS_REGLAGES } from "@/lib/compliance/journal-reglages";
import {
  JOURNAL_MODULES,
  describeAction,
  entityLabel,
  isJournalModule,
  journalSummary,
  moduleLabel,
  moduleOfAction,
  reasonLabel,
  nameFromData,
  type JournalModule,
} from "@/lib/compliance/journal-labels";

export const AUDIT_PAGE_SIZE = 50;
/** Plafond d'un export CSV (au-delà, resserrer les filtres). */
export const AUDIT_EXPORT_MAX = 20_000;
/** Lignes lues à la fois pendant un export : au-delà, la seule lecture fige les pages des autres personnes (C10-115). */
export const AUDIT_EXPORT_LOT = 500;

export interface AuditFilters {
  /** Jours inclus, AAAA-MM-JJ (fuseau Europe/Paris). */
  from?: string | null;
  to?: string | null;
  establishmentId?: string | null;
  userId?: string | null;
  /** Type d'objet exact (ex. « employee », « purchase_order »). */
  entityType?: string | null;
  /** Début du code d'action (ex. « purchase » ou « auth.mfa »). */
  action?: string | null;
  /** Une seule fiche (v0.462) : identifiant de l'objet, avec son type. */
  entityId?: string | null;
  /** Module (journal lisible, lot 3 Réglages) : HACCP, Achats, RH et Planning… (« autres » = codes non rangés). */
  /** « reglages » : les réglages de tous les modules (C07-296). */
  module?: JournalModule | "reglages" | null;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN = /^[a-z0-9_.]{1,60}$/i;

/** Filtres reçus d'une adresse : chaque valeur invalide est ignorée (jamais d'erreur). */
export function parseAuditFilters(sp: Record<string, string | string[] | undefined>): AuditFilters & { page: number } {
  const one = (k: string) => {
    const v = sp[k];
    return (Array.isArray(v) ? v[0] : v)?.trim() || null;
  };
  const day = (k: string) => {
    const v = one(k);
    return v && DAY.test(v) && isCalendarDay(v) ? v : null;
  };
  const id = (k: string) => {
    const v = one(k);
    return v && UUID.test(v) ? v : null;
  };
  const tok = (k: string) => {
    const v = one(k);
    return v && TOKEN.test(v) ? v : null;
  };
  const page = Number.parseInt(one("page") ?? "1", 10);
  // Dates saisies à l'envers : remises dans l'ordre, au lieu d'un journal vide (C07-032).
  const [d1, d2] = [day("du"), day("au")];
  const swap = d1 !== null && d2 !== null && d1 > d2;
  return {
    from: swap ? d2 : d1,
    to: swap ? d1 : d2,
    establishmentId: id("etablissement"),
    userId: id("auteur"),
    entityType: tok("objet"),
    action: tok("action"),
    entityId: id("ligne"),
    module: (() => {
      const m = one("module");
      return m === "reglages" || isJournalModule(m) ? m : null;
    })(),
    page: Number.isFinite(page) && page >= 1 ? Math.min(page, 10_000) : 1,
  };
}

/**
 * Filtre « Module » : l'action commence par l'un des débuts de code du module (ou par aucun, pour « Autres »). Le premier mot du
 * code est comparé à une liste : une expression rationnelle essayait chaque début sur chaque ligne, 1,4 s pour « Autres » sur
 * 54 000 lignes (C10-163).
 */
function moduleCondition(m: JournalModule | "reglages"): SQL {
  if (m === "reglages") return inArray(schema.auditLog.action, [...ACTIONS_REGLAGES]);
  const premier = sql`split_part(${schema.auditLog.action}, '.', 1)`;
  const liste = (prefixes: readonly string[]) => sql`${sql.param([...prefixes])}::text[]`;
  if (m === "autres") return sql`${premier} <> all(${liste(JOURNAL_MODULES.flatMap((x) => x.prefixes))})`;
  const mod = JOURNAL_MODULES.find((x) => x.code === m);
  return mod ? sql`${premier} = any(${liste(mod.prefixes)})` : sql`false`;
}

/**
 * Historique d'un salarié : sa fiche et ses contrats, y compris un contrat supprimé depuis. Le salaire changé ou la fin du
 * contrat n'y étaient pas (C02-297).
 */
function employeeEntries(ctx: AccessContext, employeeId: string): SQL {
  const A = schema.auditLog,
    K = schema.employeeContracts;
  const contracts = defaultDb
    .select({ id: sql<string>`${K.id}::text` })
    .from(K)
    .where(and(eq(K.organizationId, ctx.organizationId), eq(K.employeeId, employeeId)));
  return or(
    and(eq(A.entityType, "employee"), eq(A.entityId, employeeId)),
    and(
      eq(A.entityType, "employee_contract"),
      or(inArray(A.entityId, contracts), sql`${A.before} ->> 'employeeId' = ${employeeId}`),
    ),
  )!;
}

/**
 * Lignes de ces restaurants. Une ligne ne se corrige pas : celles écrites sans restaurant avant C07-309 se retrouvent par leur
 * fiche, qui porte l'identifiant du restaurant (« integration » : la page Facebook du restaurant).
 */
const SANS_LIEU = [...FICHES_DU_RESTAURANT, "integration"];
function desRestaurants(ids: readonly string[]): SQL {
  const A = schema.auditLog;
  if (!ids.length) return sql`false`;
  return or(
    inArray(A.establishmentId, [...ids]),
    and(isNull(A.establishmentId), inArray(A.entityType, SANS_LIEU), inArray(A.entityId, [...ids])),
  )!;
}

function conditions(ctx: AccessContext, f: AuditFilters): SQL[] {
  const A = schema.auditLog;
  const c: SQL[] = [eq(A.organizationId, ctx.organizationId)];
  if (ctx.establishmentIds !== null) c.push(desRestaurants(ctx.establishmentIds));
  if (f.establishmentId) {
    // Un établissement hors des droits du membre ne renvoie rien (pas d'erreur qui révélerait son existence).
    c.push(canAccessEstablishment(ctx, f.establishmentId) ? desRestaurants([f.establishmentId]) : sql`false`);
  }
  if (f.from && DAY.test(f.from))
    c.push(gte(A.createdAt, sql`(${f.from}::date)::timestamp AT TIME ZONE 'Europe/Paris'`));
  if (f.to && DAY.test(f.to))
    c.push(lt(A.createdAt, sql`((${f.to}::date + 1))::timestamp AT TIME ZONE 'Europe/Paris'`));
  if (f.userId) c.push(eq(A.userId, f.userId));
  const entityId = f.entityId && UUID.test(f.entityId) ? f.entityId : null;
  if (f.entityType === "employee" && entityId) c.push(employeeEntries(ctx, entityId));
  else {
    if (f.entityType) c.push(eq(A.entityType, f.entityType));
    if (entityId) c.push(eq(A.entityId, entityId));
  }
  if (f.module) c.push(moduleCondition(f.module));
  if (f.action)
    c.push(or(eq(A.action, f.action), sql`${A.action} LIKE ${`${f.action.replace(/[%_\\]/g, "\\$&")}.%`}`)!);
  return c;
}

export type AuditRow = {
  id: string;
  createdAt: Date;
  action: string;
  entityType: string;
  entityId: string | null;
  before: unknown;
  after: unknown;
  ip: string | null;
  establishmentId: string | null;
  establishmentName: string | null;
  reason: string | null;
  source: string | null;
  userAgent: string | null;
  userId: string | null;
  who: string | null;
  chainSeq: number | null;
};

/**
 * Auteur affiché d'une ligne du journal (écran et export). Pendant une assistance, l'écriture est faite avec le compte du
 * restaurant : on l'attribue à l'équipe ALTAIR, « pour » ce compte (audit admin AA-08, v0.602), sans changer la ligne (chaîne).
 */
export function auditAuthor(r: { who: string | null; userId: string | null; source: string | null }): string {
  const who = r.who ?? (r.userId ? "Compte supprimé" : "Système");
  return r.source === "assistance" ? `Équipe ALTAIR (pour ${who})` : who;
}

/** Valeurs retirées à la lecture ; le reste de la ligne (qui, quand, quoi, sur quelle fiche) reste. */
export const RESERVED_AUDIT_DATA = "Réservé : votre accès ne permet pas de lire ces données";
const RH_ENTITY = /^(employee|absence|contract|payroll|leave|candidate|signature)/;

/**
 * Le journal ne doit pas ouvrir ce que les écrans cachent (chantier 13, C13-009) : salaires, absences et acomptes pour qui
 * lit les données RH sensibles, clients et réservations pour qui y a accès. Ce que d'anciennes versions ont écrit en clair
 * (jetons, coordonnées de clients) est masqué à la lecture, pour tout le monde (C13-124).
 */
export function readableAuditData<
  T extends { action: string; entityType: string; before: unknown; after: unknown; reason: string | null },
>(ctx: AccessContext, r: T): T {
  const m = moduleOfAction(r.action);
  const rh = m === "rh" || m === "pointeuse" || RH_ENTITY.test(r.entityType);
  const client = m === "reservations" || r.entityType === "customer" || r.entityType === "reservation";
  const closed =
    (rh && !hasPermission(ctx, "team.sensitive")) ||
    (client && !hasPermission(ctx, "reservations.view") && !hasPermission(ctx, "customers.view"));
  if (closed)
    return {
      ...r,
      before: r.before === null ? null : { info: RESERVED_AUDIT_DATA },
      after: r.after === null ? null : { info: RESERVED_AUDIT_DATA },
      reason: null,
    };
  return {
    ...r,
    before: maskPersonalData(r.entityType, r.before),
    after: maskPersonalData(r.entityType, r.after),
    reason: reasonLabel(r.reason),
  };
}

function select(dbx: DB) {
  const A = schema.auditLog;
  return dbx
    .select({
      id: A.id,
      createdAt: A.createdAt,
      action: A.action,
      entityType: A.entityType,
      entityId: A.entityId,
      before: A.before,
      after: A.after,
      ip: A.ip,
      establishmentId: A.establishmentId,
      establishmentName: schema.establishments.name,
      reason: A.reason,
      source: A.source,
      userAgent: A.userAgent,
      userId: A.userId,
      who: schema.users.displayName,
      chainSeq: A.chainSeq,
    })
    .from(A)
    .leftJoin(schema.users, eq(schema.users.id, A.userId))
    .leftJoin(
      schema.establishments,
      and(
        or(
          eq(schema.establishments.id, A.establishmentId),
          and(
            isNull(A.establishmentId),
            inArray(A.entityType, SANS_LIEU),
            eq(sql`${schema.establishments.id}::text`, A.entityId),
          ),
        ),
        eq(schema.establishments.organizationId, A.organizationId),
      ),
    );
}

/** Ligne du journal mise en mots (lot 3 Réglages) : ce qui s'est passé, module, nom de l'objet. */
export type ReadableAuditRow = AuditRow & {
  module: JournalModule;
  moduleLabel: string;
  label: string;
  known: boolean;
  summary: string;
  entityLabel: string;
  entityName: string | null;
};

/** Tables dont on sait lire un nom pour remplacer l'identifiant technique (toujours dans l'organisation du membre). */
async function entityNames(ctx: AccessContext, rows: AuditRow[], dbx: DB): Promise<Map<string, string>> {
  const ids = (types: string[]) => [
    ...new Set(rows.filter((r) => r.entityId && types.includes(r.entityType)).map((r) => r.entityId!)),
  ];
  const org = ctx.organizationId;
  const out = new Map<string, string>();
  const put = (list: { id: string; name: string | null }[]) => {
    for (const x of list) if (x.name) out.set(x.id, x.name);
  };
  const E = schema.employees;
  const jobs: Promise<void>[] = [];
  const emp = ids(["employee", "employee_contract"]).filter((x) => UUID.test(x));
  if (emp.length)
    jobs.push(
      dbx
        .select({ id: E.id, name: sql<string>`${E.firstName} || ' ' || ${E.lastName}` })
        .from(E)
        .where(and(eq(E.organizationId, org), inArray(E.id, emp)))
        .then(put),
    );
  const users = ids(["user"]);
  if (users.length)
    jobs.push(
      dbx
        .select({ id: schema.users.id, name: schema.users.displayName })
        .from(schema.users)
        .innerJoin(
          schema.memberships,
          and(eq(schema.memberships.userId, schema.users.id), eq(schema.memberships.organizationId, org)),
        )
        .where(inArray(schema.users.id, users))
        .then(put),
    );
  const members = ids(["membership"]);
  if (members.length)
    jobs.push(
      dbx
        .select({ id: schema.memberships.id, name: schema.users.displayName })
        .from(schema.memberships)
        .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
        .where(and(eq(schema.memberships.organizationId, org), inArray(schema.memberships.id, members)))
        .then(put),
    );
  const simple = [
    ["establishment", schema.establishments, schema.establishments.name],
    ["company", schema.companies, schema.companies.legalName],
    ["supplier", schema.suppliers, schema.suppliers.name],
    ["purchase_item", schema.purchaseItems, schema.purchaseItems.name],
    ["recipe", schema.recipes, schema.recipes.name],
    ["equipment", schema.equipment, schema.equipment.name],
    // Clients : le nom vient de la fiche, jamais du journal (C13-124), et seulement pour qui voit ces fiches.
    ...(hasPermission(ctx, "reservations.view")
      ? ([
          ["reservation", schema.reservations, schema.reservations.name],
          ["reservation_waitlist", schema.reservationWaitlist, schema.reservationWaitlist.name],
        ] as const)
      : []),
    ...(hasPermission(ctx, "quotes.view") ? ([["lead", schema.leads, schema.leads.contactName]] as const) : []),
  ] as const;
  for (const [type, table, col] of simple) {
    const list = ids([type]);
    if (!list.length) continue;
    jobs.push(
      dbx
        .select({ id: table.id, name: col })
        .from(table)
        .where(and(eq(table.organizationId, org), inArray(table.id, list)))
        .then(put),
    );
  }
  await Promise.all(jobs);
  return out;
}

/** Met chaque ligne en mots : libellé, module, résumé des changements, nom de l'objet (base, sinon données). */
export async function readableRows(
  ctx: AccessContext,
  rows: AuditRow[],
  dbx: DB = defaultDb,
): Promise<ReadableAuditRow[]> {
  const names = await entityNames(ctx, rows, dbx);
  return rows.map((raw) => {
    const r = readableAuditData(ctx, raw);
    const d = describeAction(r.action);
    const m = moduleOfAction(r.action);
    return {
      ...r,
      module: m,
      moduleLabel: moduleLabel(m),
      label: d.label,
      known: d.known,
      summary: journalSummary(r),
      entityLabel: entityLabel(r.entityType),
      entityName: (r.entityId ? names.get(r.entityId) : null) ?? nameFromData(r.before, r.after),
    };
  });
}

/** Une page du journal, du plus récent au plus ancien, avec le nombre total de lignes correspondant aux filtres. */
export async function listAuditLog(
  ctx: AccessContext,
  f: AuditFilters,
  page = 1,
  dbx: DB = defaultDb,
): Promise<{ rows: ReadableAuditRow[]; total: number; pages: number; page: number }> {
  assertPermission(ctx, "audit.view");
  const where = and(...conditions(ctx, f));
  const A = schema.auditLog;
  const n =
    (
      await dbx
        .select({ n: sql<number>`count(*)::int` })
        .from(A)
        .where(where)
    )[0]?.n ?? 0;
  const pages = Math.max(1, Math.ceil(n / AUDIT_PAGE_SIZE));
  const p = Math.min(Math.max(1, page), pages);
  const rows = await select(dbx)
    .where(where)
    .orderBy(desc(A.createdAt), desc(A.chainSeq))
    .limit(AUDIT_PAGE_SIZE)
    .offset((p - 1) * AUDIT_PAGE_SIZE);
  return { rows: await readableRows(ctx, rows, dbx), total: n, pages, page: p };
}

/**
 * Valeurs différentes d'une colonne du journal, lues en sautant d'une valeur à la suivante dans l'index (société, colonne) :
 * une lecture par valeur au lieu de tout le journal, qui grossit chaque jour (C12-341).
 */
async function valeursDuJournal(
  organizationId: string,
  col: typeof schema.auditLog.userId | typeof schema.auditLog.entityType,
  dbx: DB,
): Promise<string[]> {
  const A = schema.auditLog;
  const suivante = (apres: SQL) =>
    sql`(select ${col} from ${A} where ${A.organizationId} = ${organizationId} and ${apres} order by ${col} limit 1)`;
  const r = await dbx.execute(sql`with recursive v(x) as (
      ${suivante(sql`${col} is not null`)}
      union all
      select ${suivante(sql`${col} > v.x`)} from v where v.x is not null
    ) select x::text as x from v where x is not null`);
  return (r.rows as { x: string }[]).map((l) => l.x);
}

/** Les mêmes listes pour un membre limité à certains établissements : ses seules lignes, lues en une fois (C10-056). */
async function valeursVisibles(ctx: AccessContext, dbx: DB) {
  const A = schema.auditLog;
  const seen = await dbx
    .select({ userId: A.userId, type: A.entityType, isType: sql<boolean>`grouping(${A.userId}) = 1` })
    .from(A)
    .where(and(...conditions(ctx, {})))
    .groupBy(sql`grouping sets ((${A.userId}), (${A.entityType}))`)
    .orderBy(A.entityType);
  return {
    ids: seen.flatMap((x) => (!x.isType && x.userId ? [x.userId] : [])),
    types: seen.filter((x) => x.isType).map((x) => x.type),
  };
}

/** Listes des filtres : auteurs et types d'objets présents dans le journal visible par ce membre. */
export async function auditFilterOptions(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "audit.view");
  const { ids, types } =
    ctx.establishmentIds === null
      ? {
          ids: await valeursDuJournal(ctx.organizationId, schema.auditLog.userId, dbx),
          types: await valeursDuJournal(ctx.organizationId, schema.auditLog.entityType, dbx),
        }
      : await valeursVisibles(ctx, dbx);
  // Auteurs réunis d'abord, comptes lus ensuite : sinon l'isolation contrôle chaque compte de tous les restaurants (C12-064).
  const authors = ids.length
    ? await dbx
        .select({ id: schema.users.id, name: schema.users.displayName })
        .from(schema.users)
        .where(inArray(schema.users.id, ids))
        .orderBy(schema.users.displayName)
        .limit(300)
    : [];
  return {
    authors,
    entityTypes: types.slice(0, 300),
  };
}

const json = (v: unknown) => (v === null || v === undefined ? "" : JSON.stringify(v));

/** Export CSV des lignes filtrées (plafonné à AUDIT_EXPORT_MAX). Le téléchargement est tracé par l'appelant. */
const PARIS_DATE_TIME = new Intl.DateTimeFormat("fr-FR", {
  timeZone: "Europe/Paris",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

const AUDIT_EXPORT_HEAD = [
  "Date (Paris)",
  "N° dans la chaîne",
  "Auteur",
  "Module",
  "Ce qui s'est passé",
  "Action (code)",
  "Objet",
  "Nom de l'objet",
  "Identifiant de l'objet",
  "Établissement",
  "Motif",
  "Canal",
  "Adresse IP",
  "Navigateur",
  "Avant",
  "Après",
];

export async function exportAuditLogCsv(
  ctx: AccessContext,
  f: AuditFilters,
  dbx: DB = defaultDb,
): Promise<{ fileName: string; body: string; rows: number; truncated: boolean }> {
  assertPermission(ctx, "audit.view");
  const A = schema.auditLog;
  // D'abord l'ordre des lignes, en une seule valeur : la liste est arrêtée une fois pour toutes, même si le journal s'allonge.
  const ordre = dbx
    .select({ id: A.id, createdAt: A.createdAt, chainSeq: A.chainSeq })
    .from(A)
    .where(and(...conditions(ctx, f)))
    .orderBy(desc(A.createdAt), desc(A.chainSeq))
    .limit(AUDIT_EXPORT_MAX + 1)
    .as("ordre");
  const [liste] = await dbx
    .select({
      ids: sql<
        string | null
      >`string_agg(${ordre.id}::text, ',' ORDER BY ${ordre.createdAt} DESC, ${ordre.chainSeq} DESC)`,
    })
    .from(ordre);
  const ids = liste?.ids ? liste.ids.split(",") : [];
  const truncated = ids.length > AUDIT_EXPORT_MAX;
  if (truncated) ids.length = AUDIT_EXPORT_MAX;
  // Un seul format réutilisé (PERF-13) : `toLocaleString` recrée le format à chaque ligne (44 µs contre 1,3 µs, ~2 s
  // sur 50 000 lignes). Texte identique, vérifié sur 100 000 dates.
  const fmt = (d: Date) => PARIS_DATE_TIME.format(d);
  const lines = [csvLine(AUDIT_EXPORT_HEAD)];
  // Jusqu'à 20 000 lignes : préparées d'un bloc, elles figeaient les pages des autres personnes (C10-036).
  const souffler = souffleur();
  for (let i = 0; i < ids.length; i += AUDIT_EXPORT_LOT) {
    const lot = ids.slice(i, i + AUDIT_EXPORT_LOT);
    const lues = await select(dbx).where(and(eq(A.organizationId, ctx.organizationId), anyUuid(A.id, lot)));
    const parId = new Map(lues.map((r) => [r.id, r]));
    for (const id of lot) {
      const raw = parId.get(id);
      if (!raw) continue;
      await souffler();
      const r = readableAuditData(ctx, raw);
      lines.push(
        csvLine([
          fmt(r.createdAt),
          r.chainSeq,
          auditAuthor(r),
          moduleLabel(moduleOfAction(r.action)),
          journalSummary(r),
          r.action,
          entityLabel(r.entityType),
          nameFromData(r.before, r.after),
          r.entityId,
          r.establishmentName ?? (r.establishmentId ? "Établissement supprimé" : ""),
          r.reason,
          r.source,
          r.ip,
          r.userAgent,
          json(r.before),
          json(r.after),
        ]),
      );
    }
  }
  const stamp = todayParis();
  // Export plafonné : le nom du fichier le dit, pour qu'un fichier incomplet ne passe jamais pour le journal entier.
  return {
    fileName: truncated
      ? `journal-audit-${stamp}-tronque-${AUDIT_EXPORT_MAX}-plus-recents.csv`
      : `journal-audit-${stamp}.csv`,
    body: csvJoin(lines),
    rows: lines.length - 1,
    truncated,
  };
}

/** Établissements proposés dans le filtre : ceux auxquels le membre a accès. */
export function visibleEstablishments<T extends { id: string }>(ctx: AccessContext, ests: T[]): T[] {
  return ests.filter((e) => canAccessEstablishment(ctx, e.id));
}

/**
 * Historique d'une ligne (v0.462, lot 2 Base de données) : qui l'a créée, qui l'a modifiée en dernier, et combien
 * d'événements la concernent, lus dans le journal d'audit (index `audit_log_entity_idx`, migration 0239).
 * null sans le droit « audit.view » (la fiche s'affiche alors sans cette ligne). Mêmes cloisonnements que le journal.
 */
export type RowHistory = {
  events: number;
  first: { at: Date; who: string; action: string } | null;
  last: { at: Date; who: string; action: string } | null;
  href: string;
};

export async function rowHistory(
  ctx: AccessContext,
  entityType: string,
  entityId: string,
  dbx: DB = defaultDb,
): Promise<RowHistory | null> {
  if (!hasPermission(ctx, "audit.view") || !TOKEN.test(entityType) || !UUID.test(entityId)) return null;
  const A = schema.auditLog;
  const where = and(...conditions(ctx, { entityType, entityId }));
  // Ouvrir ou télécharger un document n'est pas modifier la fiche : compté dans l'historique, jamais dans « modifié par ».
  const changes = sql`${A.action} !~ '[._](view|view_page|read|download|export|exported|export_employee|export_customer)$'`;
  const pick = (order: "asc" | "desc") =>
    dbx
      .select({ at: A.createdAt, action: A.action, userId: A.userId, who: schema.users.displayName, source: A.source })
      .from(A)
      .leftJoin(schema.users, eq(schema.users.id, A.userId))
      .where(order === "asc" ? where : and(where, changes))
      .orderBy(
        order === "asc" ? asc(A.createdAt) : desc(A.createdAt),
        order === "asc" ? asc(A.chainSeq) : desc(A.chainSeq),
      )
      .limit(1);
  const [count, first, last] = await Promise.all([
    dbx
      .select({ n: sql<number>`count(*)::int` })
      .from(A)
      .where(where),
    pick("asc"),
    pick("desc"),
  ]);
  const one = (r: (typeof first)[number] | undefined) =>
    r ? { at: r.at, who: auditAuthor(r), action: r.action } : null;
  return {
    events: count[0]?.n ?? 0,
    first: one(first[0]),
    last: one(last[0]),
    href: `/administration/journal?${new URLSearchParams({ objet: entityType, ligne: entityId }).toString()}`,
  };
}

/** Détail technique d'une ligne du journal : code, objet, avant / après, adresse IP. */
export type AuditEntryDetail = {
  action: string;
  entityType: string;
  entityLabel: string;
  entityId: string | null;
  chainSeq: number | null;
  before: unknown;
  after: unknown;
  ip: string | null;
  userAgent: string | null;
  /** Informations changées, en mots (C07-276). */
  changes: Changement[];
};

/** Une ligne du journal, avec les droits et le cloisonnement de la liste (données réservées ou masquées comprises). */
export async function auditEntry(ctx: AccessContext, id: string, dbx: DB = defaultDb): Promise<AuditRow | null> {
  assertPermission(ctx, "audit.view");
  if (!UUID.test(id)) return null;
  const [found] = await select(dbx)
    .where(and(...conditions(ctx, {}), eq(schema.auditLog.id, id)))
    .limit(1);
  return found ? readableAuditData(ctx, found) : null;
}

/**
 * Audit performance PERF-22 (v0.642) : le détail technique est lu à l'ouverture d'une ligne au lieu d'être envoyé deux
 * fois (cartes et tableau) avec les 50 lignes de la page. Mêmes droits et même cloisonnement que la liste.
 */
export async function auditEntryDetail(
  ctx: AccessContext,
  id: string,
  dbx: DB = defaultDb,
): Promise<AuditEntryDetail | null> {
  const r = await auditEntry(ctx, id, dbx);
  if (!r) return null;
  const E = schema.establishments;
  const noms = new Map(
    (await dbx.select({ id: E.id, name: E.name }).from(E).where(eq(E.organizationId, ctx.organizationId)))
      .filter((e) => canAccessEstablishment(ctx, e.id))
      .map((e) => [e.id, e.name]),
  );
  return {
    action: r.action,
    entityType: r.entityType,
    entityLabel: entityLabel(r.entityType),
    entityId: r.entityId,
    chainSeq: r.chainSeq,
    before: r.before,
    after: r.after,
    ip: r.ip,
    userAgent: r.userAgent,
    changes: changements(r.before, r.after, noms),
  };
}
