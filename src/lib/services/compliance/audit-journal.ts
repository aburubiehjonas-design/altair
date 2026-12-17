/**
 * Consultation du journal d'audit (TRA-003) : écran « Administration → Journal d'audit » et export CSV.
 * Droit « audit.view ». Lecture seule (le journal est en ajout seul, TRA-001).
 * Cloisonnement : un membre limité à certains établissements ne voit QUE les événements rattachés à l'un d'eux ; les
 * événements de l'organisation sans établissement (comptes, structure, réglages) sont réservés aux accès complets.
 * Les données personnelles sont déjà masquées à l'écriture (TRA-004).
 */
import { and, asc, desc, eq, gte, inArray, lt, or, sql, type SQL } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, canAccessEstablishment, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { csvDoc } from "@/lib/reports/period";

export const AUDIT_PAGE_SIZE = 50;
/** Plafond d'un export CSV (au-delà, resserrer les filtres). */
export const AUDIT_EXPORT_MAX = 20_000;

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
    return v && DAY.test(v) ? v : null;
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
  return {
    from: day("du"),
    to: day("au"),
    establishmentId: id("etablissement"),
    userId: id("auteur"),
    entityType: tok("objet"),
    action: tok("action"),
    entityId: id("ligne"),
    page: Number.isFinite(page) && page >= 1 ? Math.min(page, 10_000) : 1,
  };
}

function conditions(ctx: AccessContext, f: AuditFilters): SQL[] {
  const A = schema.auditLog;
  const c: SQL[] = [eq(A.organizationId, ctx.organizationId)];
  if (ctx.establishmentIds !== null)
    c.push(ctx.establishmentIds.length ? inArray(A.establishmentId, [...ctx.establishmentIds]) : sql`false`);
  if (f.establishmentId) {
    // Un établissement hors des droits du membre ne renvoie rien (pas d'erreur qui révélerait son existence).
    c.push(canAccessEstablishment(ctx, f.establishmentId) ? eq(A.establishmentId, f.establishmentId) : sql`false`);
  }
  if (f.from && DAY.test(f.from))
    c.push(gte(A.createdAt, sql`(${f.from}::date)::timestamp AT TIME ZONE 'Europe/Paris'`));
  if (f.to && DAY.test(f.to))
    c.push(lt(A.createdAt, sql`((${f.to}::date + 1))::timestamp AT TIME ZONE 'Europe/Paris'`));
  if (f.userId) c.push(eq(A.userId, f.userId));
  if (f.entityType) c.push(eq(A.entityType, f.entityType));
  if (f.entityId && UUID.test(f.entityId)) c.push(eq(A.entityId, f.entityId));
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
      and(eq(schema.establishments.id, A.establishmentId), eq(schema.establishments.organizationId, A.organizationId)),
    );
}

/** Une page du journal, du plus récent au plus ancien, avec le nombre total de lignes correspondant aux filtres. */
export async function listAuditLog(
  ctx: AccessContext,
  f: AuditFilters,
  page = 1,
  dbx: DB = defaultDb,
): Promise<{ rows: AuditRow[]; total: number; pages: number; page: number }> {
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
  return { rows, total: n, pages, page: p };
}

/** Listes des filtres : auteurs et types d'objets présents dans le journal visible par ce membre. */
export async function auditFilterOptions(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "audit.view");
  const A = schema.auditLog;
  const where = and(...conditions(ctx, {}));
  const [authors, entities] = await Promise.all([
    dbx
      .selectDistinct({ id: schema.users.id, name: schema.users.displayName })
      .from(A)
      .innerJoin(schema.users, eq(schema.users.id, A.userId))
      .where(where)
      .orderBy(schema.users.displayName)
      .limit(300),
    dbx.selectDistinct({ t: A.entityType }).from(A).where(where).orderBy(A.entityType).limit(300),
  ]);
  return { authors, entityTypes: entities.map((e) => e.t) };
}

const json = (v: unknown) => (v === null || v === undefined ? "" : JSON.stringify(v));

/** Export CSV des lignes filtrées (plafonné à AUDIT_EXPORT_MAX). Le téléchargement est tracé par l'appelant. */
export async function exportAuditLogCsv(
  ctx: AccessContext,
  f: AuditFilters,
  dbx: DB = defaultDb,
): Promise<{ fileName: string; body: string; rows: number; truncated: boolean }> {
  assertPermission(ctx, "audit.view");
  const A = schema.auditLog;
  const rows = await select(dbx)
    .where(and(...conditions(ctx, f)))
    .orderBy(desc(A.createdAt), desc(A.chainSeq))
    .limit(AUDIT_EXPORT_MAX + 1);
  const truncated = rows.length > AUDIT_EXPORT_MAX;
  const kept = rows.slice(0, AUDIT_EXPORT_MAX);
  const fmt = (d: Date) => d.toLocaleString("fr-FR", { timeZone: "Europe/Paris" });
  const body = csvDoc(
    [
      "Date (Paris)",
      "N° dans la chaîne",
      "Auteur",
      "Action",
      "Objet",
      "Identifiant de l'objet",
      "Établissement",
      "Motif",
      "Canal",
      "Adresse IP",
      "Navigateur",
      "Avant",
      "Après",
    ],
    kept.map((r) => [
      fmt(r.createdAt),
      r.chainSeq,
      r.who ?? (r.userId ? "Compte supprimé" : "Système"),
      r.action,
      r.entityType,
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
  const stamp = new Date().toISOString().slice(0, 10);
  // Export plafonné : le nom du fichier le dit, pour qu'un fichier incomplet ne passe jamais pour le journal entier.
  return {
    fileName: truncated
      ? `journal-audit-${stamp}-tronque-${AUDIT_EXPORT_MAX}-plus-recents.csv`
      : `journal-audit-${stamp}.csv`,
    body,
    rows: kept.length,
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
  const pick = (order: "asc" | "desc") =>
    dbx
      .select({ at: A.createdAt, action: A.action, userId: A.userId, who: schema.users.displayName })
      .from(A)
      .leftJoin(schema.users, eq(schema.users.id, A.userId))
      .where(where)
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
  const name = (r: { who: string | null; userId: string | null }) =>
    r.who ?? (r.userId ? "Compte supprimé" : "Système");
  const one = (r: (typeof first)[number] | undefined) => (r ? { at: r.at, who: name(r), action: r.action } : null);
  return {
    events: count[0]?.n ?? 0,
    first: one(first[0]),
    last: one(last[0]),
    href: `/administration/journal?${new URLSearchParams({ objet: entityType, ligne: entityId }).toString()}`,
  };
}
