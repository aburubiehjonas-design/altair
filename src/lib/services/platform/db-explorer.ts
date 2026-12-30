/**
 * Admin ALTAIR › Base de données (lot 4 du chantier Base de données, v0.491, ADR-304).
 *
 * Super-administrateur seulement. Toutes les lectures passent par `readOnly` : transaction PostgreSQL en LECTURE SEULE
 * (`SET TRANSACTION READ ONLY`, toute écriture est refusée par la base elle-même), délai de 5 s, hors isolation
 * (`withoutTenant` : la plateforme regarde toutes les organisations, volontairement). Les colonnes personnelles et secrètes
 * ne sont jamais lues : l'aperçu ne demande à la base que « rempli / vide » pour elles. Chaque ouverture d'une fiche de
 * table est inscrite au journal de la plateforme (`platform.db_view`, une fois par heure et par table).
 */
import { fmtDateTime } from "@/lib/format/date-heure";
import { and, desc, eq, gt, sql, type SQL } from "drizzle-orm";
import { ORG_KEYS, ORG_KEYS_BLOQUANTES } from "@/lib/db/org-keys";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { isPlatformAdmin } from "@/lib/services/platform/platform";
import { writeAudit } from "@/lib/services/core/audit";
import { auditChannel } from "@/lib/services/platform/data-room";
import { cleanErrorMessage } from "@/lib/services/platform/client-measures";
import { derniersEvenements, motsDuJournal } from "@/lib/services/platform/journal-recherche";
import { isCalendarDay } from "@/lib/format/date-heure";
import { ROLE_LABEL } from "@/lib/auth/permissions";
import {
  DB_DOMAINS,
  MONEY_COLUMN,
  NOT_EUROS,
  NO_DATE_OK,
  SAFE_TABLE,
  classifyColumn,
  domainOf,
  previewCell,
  previewShowsValue,
  type ColumnClass,
  type DomainKey,
} from "@/lib/platform/db-catalog";
import { PURGED_SIGNUP_NAME } from "@/lib/platform/client-filters";
import { DomainError } from "@/lib/errors";
import { codesOfWords } from "@/lib/compliance/journal-labels";

export class DbExplorerError extends DomainError {}

/**
 * Auteur d'un événement, sans nom de personne (audit admin AA-06, v0.580) : le fondateur ne suit pas les équipes des
 * restaurants. Rôle dans l'organisation de l'événement, « Équipe ALTAIR » pour l'administrateur, null hors compte (système).
 */
/** Client dont la fiche s'ouvre encore : rien pour un client supprimé. */
const LIVE_ORG = sql`CASE WHEN o.deleted_at IS NULL THEN o.id END`;
const WHO_ROLE = sql`CASE WHEN u.id IS NULL THEN NULL WHEN u.platform_admin THEN 'altair' ELSE coalesce(
  (SELECT m.role::text FROM memberships m WHERE m.user_id = u.id AND m.organization_id = l.organization_id LIMIT 1), 'compte') END`;
export function whoLabel(code: string | null): string | null {
  if (!code) return null;
  if (code === "altair") return "Équipe ALTAIR";
  if (code === "compte") return "Un compte";
  return (ROLE_LABEL as Record<string, string>)[code] ?? "Un compte";
}

/** Garde : super-administrateur actif de la plateforme, relu en base à chaque appel. */
export async function assertDbAdmin(userId: string | null | undefined, dbx: DB = defaultDb): Promise<void> {
  if (!(await isPlatformAdmin(userId, dbx))) throw new DbExplorerError("Réservé au super-administrateur ALTAIR.");
}

type Conn = Parameters<Parameters<DB["transaction"]>[0]>[0];
/** Lecture seule garantie par PostgreSQL, toutes organisations (console de la plateforme). */
export async function readOnly<T>(dbx: DB, fn: (tx: Conn) => Promise<T>): Promise<T> {
  return withoutTenant(() =>
    dbx.transaction(async (tx) => {
      await tx.execute(sql`SET TRANSACTION READ ONLY`);
      await tx.execute(sql`SET LOCAL statement_timeout = '5s'`);
      return fn(tx);
    }),
  );
}
const rows = async <T>(tx: Conn, q: SQL) => (await tx.execute(q)).rows as T[];
const parIds = (ids: string[]) => sql`l.id = ANY (${`{${ids.join(",")}}`}::uuid[])`;

export type TableRow = {
  name: string;
  domain: DomainKey | null;
  rows: number;
  bytes: number;
  columns: number;
  rls: boolean;
  tenant: boolean;
  personal: number;
  secret: number;
  writes: number;
};

type RawTable = {
  t: string;
  rows: string;
  bytes: string;
  rls: boolean;
  tenant: boolean;
  writes: string;
  uncounted: boolean;
};
type RawCol = { t: string; c: string; ty: string };

/**
 * PostgreSQL ne mesure pas une petite table (moins de 50 écritures) : son estimation reste à 0 ou au seul nombre
 * d'écritures depuis le redémarrage. Ces tables tiennent dans quelques pages, on compte vraiment (C14-184).
 */
const UNCOUNTED = sql`(c.reltuples < 0 AND pg_relation_size(c.oid) BETWEEN 1 AND 8388608)`;
async function countUnmeasured(tx: Conn, tables: RawTable[]) {
  const todo = tables.filter((t) => t.uncounted);
  if (!todo.length) return;
  const counts = await rows<{ t: string; n: string }>(
    tx,
    sql.join(
      todo.map((t) => sql`SELECT ${t.t}::text AS t, count(*)::bigint AS n FROM ${sql.identifier(t.t)}`),
      sql` UNION ALL `,
    ),
  );
  const byName = new Map(counts.map((c) => [c.t, c.n]));
  for (const t of todo) t.rows = byName.get(t.t) ?? t.rows;
}

async function tablesAndColumns(tx: Conn) {
  const tables = await rows<RawTable>(
    tx,
    sql`
    SELECT c.relname AS t, greatest(coalesce(s.n_live_tup, 0), c.reltuples::bigint, 0)::bigint AS rows, pg_total_relation_size(c.oid)::bigint AS bytes,
      c.relrowsecurity AS rls, coalesce(s.n_tup_ins + s.n_tup_upd + s.n_tup_del, 0)::bigint AS writes,
      EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'organization_id' AND NOT a.attisdropped) AS tenant,
      ${UNCOUNTED} AS uncounted
    FROM pg_class c LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND c.relname NOT LIKE '\\_\\_%'
    ORDER BY c.relname`,
  );
  await countUnmeasured(tx, tables);
  const cols = await rows<RawCol>(
    tx,
    sql`SELECT table_name AS t, column_name AS c, data_type AS ty FROM information_schema.columns WHERE table_schema = 'public'`,
  );
  // Une vue (extension) n'est pas une table d'ALTAIR : ses colonnes ne comptent nulle part.
  const names = new Set(tables.map((t) => t.t));
  return { tables, cols: cols.filter((c) => names.has(c.t)) };
}

function summarize(tables: RawTable[], cols: RawCol[]): TableRow[] {
  const byTable = new Map<string, Record<ColumnClass, number>>();
  for (const c of cols) {
    const k = byTable.get(c.t) ?? { normal: 0, personnel: 0, secret: 0 };
    k[classifyColumn(c.t, c.c, c.ty)]++;
    byTable.set(c.t, k);
  }
  return tables.map((t) => {
    const k = byTable.get(t.t) ?? { normal: 0, personnel: 0, secret: 0 };
    return {
      name: t.t,
      domain: domainOf(t.t),
      rows: Number(t.rows),
      bytes: Number(t.bytes),
      columns: k.normal + k.personnel + k.secret,
      rls: t.rls,
      tenant: t.tenant,
      personal: k.personnel,
      secret: k.secret,
      writes: Number(t.writes),
    };
  });
}

/** Vue d'ensemble : taille, domaines, liens entre domaines, liste des tables. */
export async function dbOverview(userId: string, dbx: DB = defaultDb) {
  await assertDbAdmin(userId, dbx);
  return readOnly(dbx, async (tx) => {
    const { tables, cols } = await tablesAndColumns(tx);
    const list = summarize(tables, cols);
    const [size] = await rows<{ bytes: string; version: string }>(
      tx,
      sql`SELECT pg_database_size(current_database())::bigint AS bytes, current_setting('server_version') AS version`,
    );
    const fks = await rows<{ src: string; dst: string }>(
      tx,
      sql`
      SELECT cl.relname AS src, cf.relname AS dst FROM pg_constraint k JOIN pg_class cl ON cl.oid = k.conrelid JOIN pg_class cf ON cf.oid = k.confrelid
      WHERE k.contype = 'f' AND k.connamespace = 'public'::regnamespace`,
    );
    const domains = DB_DOMAINS.map((d) => {
      const mine = list.filter((t) => t.domain === d.key);
      return {
        key: d.key,
        label: d.label,
        hint: d.hint,
        tables: mine.length,
        rows: mine.reduce((s, t) => s + t.rows, 0),
        bytes: mine.reduce((s, t) => s + t.bytes, 0),
        personal: mine.reduce((s, t) => s + t.personal, 0),
        biggest: [...mine]
          .sort((a, b) => b.bytes - a.bytes)
          .slice(0, 5)
          .map((t) => t.name),
      };
    });
    const links = new Map<string, number>();
    for (const f of fks) {
      const a = domainOf(f.src);
      const b = domainOf(f.dst);
      if (!a || !b || a === b) continue;
      const key = [a, b].sort().join("|");
      links.set(key, (links.get(key) ?? 0) + 1);
    }
    return {
      bytes: Number(size?.bytes ?? 0),
      version: size?.version ?? null,
      tables: list,
      domains,
      relations: fks.length,
      links: [...links.entries()]
        .map(([k, n]) => {
          const [a, b] = k.split("|") as [DomainKey, DomainKey];
          return { a, b, n };
        })
        .sort((x, y) => y.n - x.n),
      personal: list.reduce((s, t) => s + t.personal, 0),
      secret: list.reduce((s, t) => s + t.secret, 0),
    };
  });
}

/** Tables dont les fiches portent un autre nom au journal (un test vérifie qu'aucun type du journal n'est oublié). */
const AUDIT_NAME: Record<string, string> = {
  business_documents: "document",
  establishment_contract_trames: "contract_trame",
  establishment_fee_rules: "fee_rule",
  expense_entries: "expense",
  feedback_items: "feedback",
  integration_connections: "integration",
  marketing_campaigns: "campaign",
  planning_absences: "accident_stop",
  retention_states: "retention_rule",
  sales_quizzes: "sales_quiz",
};

/**
 * Types d'entrées du journal pour une table (« employees » → « employee »). « period_closes » et « payslip_batches » ont deux
 * singuliers possibles (close, batch) : les deux sont cherchés, sinon la fiche affirmait « Aucun événement » (C14-106).
 */
export function auditTypesFor(table: string): string[] {
  const types = [table, table.replace(/ies$/, "y").replace(/s$/, "")];
  if (table.endsWith("es")) types.push(table.slice(0, -2));
  if (AUDIT_NAME[table]) types.push(AUDIT_NAME[table]);
  return [...new Set(types)];
}

/** Fiche d'une table : colonnes, liens, index, contrôles, aperçu masqué, derniers événements. Ouverture journalisée. */
export async function dbTable(userId: string, table: string, dbx: DB = defaultDb, now: Date = new Date()) {
  await assertDbAdmin(userId, dbx);
  if (!SAFE_TABLE.test(table)) throw new DbExplorerError("Table inconnue.");
  const data = await readOnly(dbx, async (tx) => {
    const [t] = await rows<RawTable & { hasCreated: boolean }>(
      tx,
      sql`
      SELECT c.relname AS t, greatest(coalesce(s.n_live_tup, 0), c.reltuples::bigint, 0)::bigint AS rows, pg_total_relation_size(c.oid)::bigint AS bytes,
        c.relrowsecurity AS rls, coalesce(s.n_tup_ins + s.n_tup_upd + s.n_tup_del, 0)::bigint AS writes,
        EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'organization_id' AND NOT a.attisdropped) AS tenant,
        EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'created_at' AND NOT a.attisdropped) AS "hasCreated",
        ${UNCOUNTED} AS uncounted
      FROM pg_class c LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid
      WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND c.relname = ${table}`,
    );
    if (!t) return null;
    await countUnmeasured(tx, [t]);
    const columns = await rows<{
      c: string;
      ty: string;
      udt: string;
      nullable: string;
      def: string | null;
      len: number | null;
      prec: number | null;
      scale: number | null;
    }>(
      tx,
      sql`
      SELECT column_name AS c, data_type AS ty, udt_name AS udt, is_nullable AS nullable, column_default AS def,
        character_maximum_length AS len, numeric_precision AS prec, numeric_scale AS scale
      FROM information_schema.columns WHERE table_schema = 'public' AND table_name = ${table} ORDER BY ordinal_position`,
    );
    const outLinks = await rows<{ col: string; dst: string; rule: string }>(
      tx,
      sql`
      SELECT a.attname AS col, cf.relname AS dst, k.confdeltype AS rule FROM pg_constraint k
      JOIN pg_class cl ON cl.oid = k.conrelid JOIN pg_class cf ON cf.oid = k.confrelid
      JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
      WHERE k.contype = 'f' AND cl.relname = ${table} AND k.connamespace = 'public'::regnamespace
        AND k.conname NOT LIKE '%\\_org\\_fk' ORDER BY a.attname`,
    );
    const inLinks = await rows<{ src: string; col: string }>(
      tx,
      sql`
      SELECT cl.relname AS src, a.attname AS col FROM pg_constraint k
      JOIN pg_class cl ON cl.oid = k.conrelid JOIN pg_class cf ON cf.oid = k.confrelid
      JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
      WHERE k.contype = 'f' AND cf.relname = ${table} AND k.connamespace = 'public'::regnamespace
        AND k.conname NOT LIKE '%\\_org\\_fk' ORDER BY cl.relname, a.attname`,
    );
    const indexes = await rows<{ name: string; def: string }>(
      tx,
      sql`SELECT indexname AS name, indexdef AS def FROM pg_indexes WHERE schemaname = 'public' AND tablename = ${table} ORDER BY indexname`,
    );
    const checks = await rows<{ name: string; def: string }>(
      tx,
      sql`
      SELECT k.conname AS name, pg_get_constraintdef(k.oid) AS def FROM pg_constraint k JOIN pg_class cl ON cl.oid = k.conrelid
      WHERE k.contype IN ('c', 'u') AND cl.relname = ${table} AND k.connamespace = 'public'::regnamespace ORDER BY k.conname`,
    );
    const triggers = await rows<{ name: string }>(
      tx,
      sql`
      SELECT tg.tgname AS name FROM pg_trigger tg JOIN pg_class cl ON cl.oid = tg.tgrelid
      WHERE NOT tg.tgisinternal AND cl.relname = ${table} AND cl.relnamespace = 'public'::regnamespace ORDER BY tg.tgname`,
    );

    // Aperçu : les valeurs personnelles et secrètes ne quittent jamais la base (seulement « rempli ou vide »).
    const cls = columns.map((c) => ({ ...c, cls: classifyColumn(table, c.c, c.ty) }));
    const pick = cls.map((c) => {
      const id = sql.identifier(c.c);
      if (c.ty === "bytea") return sql`octet_length(${id}) AS ${id}`;
      // Liste blanche (AA-01) : tout ce qui n'est pas sûr ne quitte jamais la base, seulement « rempli ou vide ».
      if (!previewShowsValue(table, c.c, c.ty)) return sql`(${id} IS NOT NULL) AS ${id}`;
      if (["text", "character varying", "jsonb", "json", "ARRAY", "USER-DEFINED"].includes(c.ty))
        return sql`left(${id}::text, 120) AS ${id}`;
      return id;
    });
    // Les vingt lignes les plus récentes d'abord, leur contenu ensuite : la base préparait le texte de CHAQUE ligne avant de
    // trier, 6 s pour les ventes de vingt restaurants (C10-119). « NULLS LAST » empêche de se servir d'un index.
    const nullable = columns.find((c) => c.c === "created_at")?.nullable === "YES";
    const recent = nullable ? sql`created_at DESC NULLS LAST` : sql`created_at DESC`;
    const from = t.hasCreated
      ? sql`${sql.identifier(table)} WHERE ctid = ANY (ARRAY(SELECT ctid FROM ${sql.identifier(table)} ORDER BY ${recent} LIMIT 20)) ORDER BY ${recent}`
      : sql`${sql.identifier(table)} LIMIT 20`;
    const preview = pick.length
      ? await rows<Record<string, unknown>>(tx, sql`SELECT ${sql.join(pick, sql`, `)} FROM ${from}`)
      : [];
    // Le client de chaque ligne par son nom : un identifiant ne dit pas à qui est la ligne (C14-185).
    const orgIds = [
      ...new Set(preview.map((r) => r.organization_id).filter((v): v is string => typeof v === "string")),
    ];
    const orgNames = new Map(
      orgIds.length
        ? (
            await rows<{ id: string; name: string }>(
              tx,
              sql`SELECT id::text AS id, name FROM organizations WHERE id IN (${sql.join(
                orgIds.map((x) => sql`${x}::uuid`),
                sql`, `,
              )})`,
            )
          ).map((o) => [o.id, o.name])
        : [],
    );
    const types = auditTypesFor(table);
    const derniers = await derniersEvenements(tx, { actions: [], types, limit: 15 });
    const events = await rows<{
      action: string;
      entityId: string | null;
      at: Date;
      who: string | null;
      org: string | null;
      orgId: string | null;
      source: string | null;
    }>(
      tx,
      sql`
      SELECT l.action, l.entity_id AS "entityId", l.created_at AS at, ${WHO_ROLE} AS who, o.name AS org, ${LIVE_ORG} AS "orgId", l.source
      FROM audit_log l LEFT JOIN users u ON u.id = l.user_id LEFT JOIN organizations o ON o.id = l.organization_id
      WHERE ${parIds(derniers)} ORDER BY l.created_at DESC, l.id DESC`,
    );
    return {
      name: table,
      domain: domainOf(table),
      rows: Number(t.rows),
      bytes: Number(t.bytes),
      rls: t.rls,
      tenant: t.tenant,
      writes: Number(t.writes),
      columns: cls.map((c) => ({
        name: c.c,
        type:
          c.ty === "USER-DEFINED"
            ? c.udt
            : c.ty === "numeric" && c.prec
              ? `numeric(${c.prec},${c.scale ?? 0})`
              : c.len
                ? `${c.ty}(${c.len})`
                : c.ty,
        required: c.nullable === "NO",
        hasDefault: !!c.def,
        cls: c.cls,
        link: outLinks.find((l) => l.col === c.c)?.dst ?? null,
      })),
      outLinks,
      inLinks,
      indexes,
      checks,
      triggers: triggers.map((x) => x.name),
      preview: preview.map((r) =>
        cls.map((c) => {
          const v = r[c.c];
          if (c.c === "organization_id" && orgNames.has(String(v))) return orgNames.get(String(v))!;
          if (c.ty === "bytea") return v == null ? "—" : `[binaire ${v} o]`;
          if (c.cls === "secret") return v ? "[secret]" : "—";
          if (c.cls === "personnel") return v ? "••••" : "—";
          if (!previewShowsValue(table, c.c, c.ty)) return v ? "[texte]" : "—";
          return previewCell(table, c.c, v, c.ty);
        }),
      ),
      events: events.map((e) => ({ ...e, who: whoLabel(e.who) })),
      /** Mot à chercher dans « Qui a fait quoi » pour tout retrouver ; absent quand un seul mot ne couvre pas tous les types. */
      auditType: types.find((x) => types.every((y) => y.includes(x))) ?? null,
    };
  });
  if (!data) throw new DbExplorerError("Table inconnue.");
  await recordDbView(userId, table, dbx, now);
  return data;
}

export const DB_VIEW_DEDUP_MINUTES = 60;
/** Trace l'ouverture d'une fiche de table (journal de la plateforme), une fois par heure et par table. */
export async function recordDbView(
  userId: string,
  table: string,
  dbx: DB = defaultDb,
  now: Date = new Date(),
): Promise<boolean> {
  await assertDbAdmin(userId, dbx);
  const since = new Date(now.getTime() - DB_VIEW_DEDUP_MINUTES * 60_000);
  return withoutTenant(async () => {
    const [recent] = await dbx
      .select({ id: schema.auditLog.id })
      .from(schema.auditLog)
      .where(
        and(
          eq(schema.auditLog.action, "platform.db_view"),
          eq(schema.auditLog.entityId, table),
          eq(schema.auditLog.userId, userId),
          gt(schema.auditLog.createdAt, since),
        ),
      )
      .limit(1);
    if (recent) return false;
    await writeAudit(dbx, {
      organizationId: null,
      userId,
      action: "platform.db_view",
      entityType: "db_table",
      entityId: table,
    });
    return true;
  });
}

/** Connexions en erreur nommées sur la page Sources : au-delà, le total reste dans le tableau. */
export const SOURCES_FAILING_MAX = 50;
/** Sources : connecteurs par fournisseur, dernières lectures, canaux d'écriture des 30 derniers jours. */
export async function dbSources(userId: string, dbx: DB = defaultDb, now: Date = new Date()) {
  await assertDbAdmin(userId, dbx);
  const since = new Date(now.getTime() - 30 * 86_400_000);
  return readOnly(dbx, async (tx) => {
    const connectors = await rows<{
      provider: string;
      total: number;
      connected: number;
      errors: number;
      lastSync: Date | null;
      orgs: number;
    }>(
      tx,
      // Connecteur débranché exprès, client supprimé ou suspendu : ni un client branché ni une erreur (C14-056).
      sql`
      SELECT c.provider, count(*)::int AS total, count(*) FILTER (WHERE c.status = 'connected')::int AS connected,
        count(*) FILTER (WHERE c.status = 'error' OR c.last_error IS NOT NULL)::int AS errors, max(c.last_sync_at) AS "lastSync",
        count(DISTINCT c.organization_id)::int AS orgs
      FROM integration_connections c JOIN organizations o ON o.id = c.organization_id
      WHERE c.status NOT IN ('disabled', 'not_configured') AND o.deleted_at IS NULL AND o.suspended_at IS NULL
      GROUP BY c.provider ORDER BY c.provider`,
    );
    // Quel client, quel logiciel et pourquoi : « 4 en erreur » ne disait pas qui aider (C14-190).
    const failing = await rows<{
      id: string;
      orgId: string;
      org: string;
      provider: string;
      error: string | null;
      lastSync: Date | null;
    }>(
      tx,
      sql`
      SELECT c.id, o.id AS "orgId", o.name AS org, c.provider, c.last_error AS error, c.last_sync_at AS "lastSync"
      FROM integration_connections c JOIN organizations o ON o.id = c.organization_id
      WHERE c.status NOT IN ('disabled', 'not_configured') AND (c.status = 'error' OR c.last_error IS NOT NULL)
        AND o.deleted_at IS NULL AND o.suspended_at IS NULL
      ORDER BY c.last_sync_at ASC NULLS FIRST, o.name, c.provider LIMIT ${SOURCES_FAILING_MAX}`,
    );
    const runs = await rows<{ provider: string; outcome: string; finishedAt: Date }>(
      tx,
      // Mêmes clients que la liste : l'échec d'un client suspendu s'affichait sur la ligne des clients ouverts (C14-087).
      sql`
      SELECT DISTINCT ON (r.provider) r.provider, r.outcome, r.finished_at AS "finishedAt"
      FROM integration_sync_runs r JOIN organizations o ON o.id = r.organization_id
      WHERE o.deleted_at IS NULL AND o.suspended_at IS NULL
      ORDER BY r.provider, r.finished_at DESC`,
    );
    const channels = await rows<{ source: string | null; n: number; orgs: number }>(
      tx,
      sql`
      SELECT source, sum(c)::int AS n, count(organization_id)::int AS orgs
      FROM (SELECT ${auditChannel("audit_log")} AS source, organization_id, count(*) AS c FROM audit_log WHERE created_at > ${since.toISOString()}::timestamptz
        GROUP BY 1, organization_id) x
      GROUP BY source ORDER BY n DESC`,
    );
    const tablets = await rows<{ n: number }>(
      tx,
      sql`SELECT count(*)::int AS n FROM tablet_devices t JOIN organizations o ON o.id = t.organization_id
      WHERE t.revoked_at IS NULL AND o.deleted_at IS NULL AND o.suspended_at IS NULL`,
    );
    return {
      connectors: connectors.map((c) => ({ ...c, last: runs.find((r) => r.provider === c.provider) ?? null })),
      failing: failing.map((f) => ({ ...f, error: f.error ? cleanErrorMessage(f.error) : null })),
      channels,
      tablets: tablets[0]?.n ?? 0,
    };
  });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** La page affiche les libellés français : la recherche les comprend, en plus des codes. */
function motsCherches(q: string, journal: { actions: string[]; types: string[] }) {
  const found = codesOfWords(q);
  const mot = q.toLowerCase();
  const sujets = new Set<string>(found.subjects);
  const codes = new Set<string>(found.actions);
  return {
    actions: journal.actions.filter(
      (a) => a.toLowerCase().includes(mot) || codes.has(a) || sujets.has(a.split(".")[0]!),
    ),
    types: journal.types.filter((t) => t.toLowerCase().includes(mot) || sujets.has(t)),
  };
}

/** Qui a fait quoi, toutes organisations (valeurs personnelles déjà masquées à l'écriture du journal). */
export async function dbActivity(
  userId: string,
  filter: { org?: string; q?: string; since?: string; until?: string; limit?: number; page?: number } = {},
  dbx: DB = defaultDb,
) {
  await assertDbAdmin(userId, dbx);
  const limit = Math.min(Math.max(filter.limit ?? 100, 1), 300);
  const offset = (Math.max(1, Math.trunc(filter.page ?? 1) || 1) - 1) * limit;
  const dates: SQL[] = [];
  // « Du » : ce qui s'est passé un jour précis, avec « Jusqu'au » (C14-229).
  if (filter.since && isCalendarDay(filter.since))
    dates.push(sql`l.created_at >= (${filter.since}::date::timestamp AT TIME ZONE 'Europe/Paris')`);
  // « Jusqu'au » : la fin du jour choisi à Paris, pour remonter le journal sans tourner deux cents pages (C14-187).
  if (filter.until && isCalendarDay(filter.until))
    dates.push(sql`l.created_at < ((${filter.until}::date + 1)::timestamp AT TIME ZONE 'Europe/Paris')`);
  const org = filter.org && UUID.test(filter.org) ? filter.org : null;
  const q = (filter.q ?? "").trim().slice(0, 60);
  return readOnly(dbx, async (tx) => {
    const conds: SQL[] = [...dates];
    if (org) conds.push(sql`l.organization_id = ${org}::uuid`);
    let page = sql`LIMIT ${limit + 1} OFFSET ${offset}`;
    if (q) {
      const cherche = motsCherches(q, await motsDuJournal(tx));
      if (org)
        conds.push(sql`(l.action = ANY (${`{${cherche.actions.map((x) => JSON.stringify(x)).join(",")}}`}::text[])
          OR l.entity_type = ANY (${`{${cherche.types.map((x) => JSON.stringify(x)).join(",")}}`}::text[]))`);
      else {
        conds.splice(
          0,
          conds.length,
          parIds(await derniersEvenements(tx, { ...cherche, dates, limit: limit + 1, offset })),
        );
        page = sql``;
      }
    }
    const where = conds.length ? sql`WHERE ${sql.join(conds, sql` AND `)}` : sql``;
    const events = await rows<{
      id: string;
      action: string;
      entityType: string;
      entityId: string | null;
      at: Date;
      who: string | null;
      org: string | null;
      orgId: string | null;
      source: string | null;
      changed: string[] | null;
    }>(
      tx,
      sql`
      SELECT l.id, l.action, l.entity_type AS "entityType", l.entity_id AS "entityId", l.created_at AS at, ${WHO_ROLE} AS who,
        o.name AS org, ${LIVE_ORG} AS "orgId", l.source,
        (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(CASE WHEN jsonb_typeof(l.after) = 'object' THEN l.after ELSE '{}'::jsonb END) k) AS changed
      FROM audit_log l LEFT JOIN users u ON u.id = l.user_id LEFT JOIN organizations o ON o.id = l.organization_id
      ${where} ORDER BY l.created_at DESC, l.id DESC ${page}`,
    );
    const orgs = await rows<{ id: string; name: string }>(
      tx,
      sql`SELECT id, name FROM organizations WHERE is_demo = false AND name <> ${PURGED_SIGNUP_NAME} ORDER BY name LIMIT 5000`,
    );
    const chains = await rows<{ org: string | null; ok: boolean; at: Date }>(
      tx,
      sql`
      SELECT DISTINCT ON (c.organization_id) o.name AS org, c.ok, c.checked_at AS at FROM audit_chain_checks c LEFT JOIN organizations o ON o.id = c.organization_id
      ORDER BY c.organization_id, c.checked_at DESC`,
    );
    return {
      events: events.slice(0, limit).map((e) => ({ ...e, who: whoLabel(e.who) })),
      /** Une ligne de plus a été lue : il y a une page suivante. */
      more: events.length > limit,
      orgs,
      chains: {
        total: chains.length,
        failed: chains.filter((c) => !c.ok).length,
        last: chains.reduce<Date | null>((m, c) => (!m || c.at > m ? c.at : m), null),
      },
    };
  });
}

/** Tables d'organisation volontairement hors isolation (migration 0121) : toujours filtrées par les services. */
export const RLS_EXEMPT: Record<string, string> = {
  memberships: "liste des organisations d'un compte (changement d'organisation)",
  sessions: "organisation active de la session",
  audit_log: "événements sans organisation (connexion) ; journal en ajout seul",
  account_invites: "liens d'invitation, invalidés d'une organisation à l'autre",
};

export type HealthRule = {
  key: string;
  label: string;
  why: string;
  count: number;
  examples: string[];
  tone: "ok" | "warning" | "danger" | "info";
};

/** Santé et homogénéité : les règles du test `db-regles`, mesurées en direct sur la base en ligne. */
export async function dbHealth(userId: string, dbx: DB = defaultDb, now: Date = new Date()) {
  await assertDbAdmin(userId, dbx);
  return readOnly(dbx, async (tx) => {
    const list = async (q: SQL) => (await rows<{ x: string }>(tx, q)).map((r) => r.x);
    // Tables d'ALTAIR seulement : les vues d'une extension (pg_stat_statements, en ligne) comptent en virgule flottante (C14-152).
    const tableColumns = sql`information_schema.columns JOIN information_schema.tables USING (table_schema, table_name)
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`;
    // Clé « même restaurant » (organization_id, col), v0.622 : l'index de col suffit, organization_id est retiré de la comparaison.
    const fkNoIndex = await list(sql`
      WITH k AS (
        SELECT c.conrelid, c.conname, CASE WHEN c.conname LIKE '%\\_org\\_fk' THEN array_remove(c.conkey, (
          SELECT a.attnum FROM pg_attribute a WHERE a.attrelid = c.conrelid AND a.attname = 'organization_id')) ELSE c.conkey END AS cols
        FROM pg_constraint c WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace)
      SELECT k.conrelid::regclass::text || '.' || k.conname AS x FROM k
      WHERE NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = k.conrelid
          AND (i.indkey::int2[])[0:array_length(k.cols, 1) - 1] @> k.cols AND (i.indkey::int2[])[0:array_length(k.cols, 1) - 1] <@ k.cols)`);
    const floats = await list(
      sql`SELECT table_name || '.' || column_name AS x FROM ${tableColumns} AND data_type IN ('real', 'double precision')`,
    );
    const money = (
      await list(
        sql`SELECT table_name || '.' || column_name AS x FROM ${tableColumns} AND data_type = 'numeric' AND column_name ~ ${MONEY_COLUMN} AND numeric_precision IS DISTINCT FROM 19`,
      )
    ).filter((c) => !NOT_EUROS.includes(c));
    const noTz = await list(
      sql`SELECT table_name || '.' || column_name AS x FROM ${tableColumns} AND data_type = 'timestamp without time zone'`,
    );
    const noDate = (
      await list(sql`
      SELECT c.relname AS x FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND c.relname NOT LIKE '\\_\\_%'
        AND NOT EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped AND a.atttypid = 'timestamptz'::regtype)`)
    ).filter((t) => !NO_DATE_OK.includes(t));
    const noRls = (
      await list(sql`
      SELECT c.relname AS x FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND NOT c.relrowsecurity
        AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'organization_id' AND NOT a.attisdropped)`)
    ).filter((t) => !RLS_EXEMPT[t]);
    // C12-007 et C12-013 : une clé « même restaurant » que la migration n'a pas pu poser ne laissait qu'une ligne de journal.
    const orgKeys = new Set(
      await list(
        sql`SELECT conname AS x FROM pg_constraint WHERE contype = 'f' AND convalidated AND conname LIKE '%\\_org\\_fk'`,
      ),
    );
    const orgKeysBad = [
      ...ORG_KEYS.map(([t, c]) => `${t}_${c}_org_fk`).filter((k) => !orgKeys.has(k)),
      ...(await list(sql.raw(ORG_KEYS_BLOQUANTES))),
    ];
    const { tables, cols } = await tablesAndColumns(tx);
    const unclassified = tables.map((t) => t.t).filter((t) => !domainOf(t));
    const chains = await rows<{ ok: boolean; at: Date; org: string | null }>(
      tx,
      sql`
      SELECT DISTINCT ON (c.organization_id) c.ok, c.checked_at AS at, o.name AS org FROM audit_chain_checks c LEFT JOIN organizations o ON o.id = c.organization_id
      ORDER BY c.organization_id, c.checked_at DESC`,
    );
    const retention = await rows<{ last: Date | null; applied: number }>(
      tx,
      sql`SELECT max(last_run_at) AS last, coalesce(sum(last_applied), 0)::int AS applied FROM retention_states`,
    );
    const personal = cols.filter((c) => classifyColumn(c.t, c.c, c.ty) === "personnel").length;
    const secret = cols.filter((c) => classifyColumn(c.t, c.c, c.ty) === "secret").length;
    const ex = (a: string[]) => a.slice(0, 8);
    const rule = (
      key: string,
      label: string,
      why: string,
      items: string[],
      bad: "warning" | "danger" = "warning",
    ): HealthRule => ({ key, label, why, count: items.length, examples: ex(items), tone: items.length ? bad : "ok" });
    const failed = chains.filter((c) => !c.ok);
    const lastRun = retention[0]?.last ? new Date(retention[0].last) : null;
    const rules: HealthRule[] = [
      rule(
        "index",
        "Chaque lien entre tables a son index",
        "Sans index, suivre un lien relit toute la table.",
        fkNoIndex,
      ),
      rule(
        "float",
        "Aucun nombre à virgule flottante",
        "L'argent et les quantités restent exacts au centime.",
        floats,
        "danger",
      ),
      rule("argent", "L'argent au même format (19 chiffres)", "Mêmes règles d'arrondi partout.", money),
      rule("fuseau", "Toutes les dates avec fuseau horaire", "Aucune heure décalée entre l'été et l'hiver.", noTz),
      rule("date", "Chaque table dit quand une ligne est née", "Base de toute durée de conservation.", noDate),
      rule(
        "rls",
        "Chaque table d'un restaurant est cloisonnée",
        `Isolation dans la base (sauf ${Object.keys(RLS_EXEMPT).length} tables partagées, toujours filtrées).`,
        noRls,
        "danger",
      ),
      rule(
        "restaurants",
        "Aucun lien possible entre deux restaurants",
        `La base refuse une ligne qui cite celle d'un autre restaurant (${ORG_KEYS.length} liens surveillés).`,
        orgKeysBad,
        "danger",
      ),
      rule("domaine", "Chaque table est rangée dans un domaine", "La carte de la base reste complète.", unclassified),
      {
        key: "chaine",
        label: "Journal « qui a fait quoi » intact",
        why: "Contrôlé chaque nuit, organisation par organisation.",
        count: failed.length,
        examples: failed.slice(0, 8).map((c) => c.org ?? "Plateforme"),
        tone: !chains.length ? "info" : failed.length ? "danger" : "ok",
      },
      {
        key: "conservation",
        label: "Durées de conservation appliquées",
        why: "Passage de nuit (préavis 30 jours).",
        count: lastRun && now.getTime() - lastRun.getTime() < 2 * 86_400_000 ? 0 : 1,
        examples: lastRun ? [`dernier passage ${fmtDateTime(lastRun)}`] : ["aucun passage enregistré"],
        tone: lastRun && now.getTime() - lastRun.getTime() < 2 * 86_400_000 ? "ok" : "warning",
      },
    ];
    return { rules, personal, secret, chains: { total: chains.length, failed: failed.length } };
  });
}

/** Dernières ouvertures de fiches de table (pour la page Santé : qui a regardé quoi). */
export async function dbViews(userId: string, dbx: DB = defaultDb) {
  await assertDbAdmin(userId, dbx);
  return withoutTenant(async () =>
    dbx
      .select({ table: schema.auditLog.entityId, at: schema.auditLog.createdAt, who: schema.users.displayName })
      .from(schema.auditLog)
      .leftJoin(schema.users, eq(schema.users.id, schema.auditLog.userId))
      .where(eq(schema.auditLog.action, "platform.db_view"))
      .orderBy(desc(schema.auditLog.createdAt))
      .limit(20),
  );
}
