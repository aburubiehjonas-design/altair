/**
 * Garde de la base (lot 6 du chantier Base de données, v0.497, ADR-308), une fois par nuit à partir de 4 h :
 *
 * 1. Cloisonnement des restaurants : chaque table qui porte `organization_id` (sauf les 4 tables partagées, documentées) a la
 *    sécurité par ligne active, la politique `tenant_isolation` qui filtre sur `altair_current_org()` pour le rôle
 *    `altair_tenant`, et aucune autre politique qui pourrait ouvrir l'accès. Le rôle `altair_tenant` n'est ni super-utilisateur
 *    ni autorisé à contourner le cloisonnement.
 * 2. Délai des requêtes : la limite de l'application (ALTAIR_DB_STATEMENT_TIMEOUT_MS, 30 s par défaut, 2 min au plus).
 * 3. Taille et croissance : une mesure par table et par jour (`db_table_stats`) ; une table qui grossit anormalement est signalée.
 *
 * Un problème de cloisonnement fait échouer l'étape du planificateur : le signal de vie extérieur (Healthchecks.io) passe en
 * échec et prévient le porteur par e-mail, la supervision de la plateforme l'affiche. La croissance n'est qu'un avertissement.
 */
import { pluriel } from "@/lib/format/pluriel";
import { desc, lt, sql } from "drizzle-orm";
import { db as defaultDb, poolLimits, schema, type DB } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { RLS_EXEMPT, assertDbAdmin } from "@/lib/services/platform/db-explorer";
import type { Check } from "@/lib/services/platform/supervision";

export const DB_GUARD_HOUR = 4;
const DAY_MS = 86_400_000;
/** Croissance signalée : plus de 1 Go en 7 jours, ou taille multipliée par 3 en 7 jours au-delà de 100 Mo. */
export const GROWTH_ALERT_BYTES = 1024 ** 3;
export const GROWTH_FACTOR = 3;
export const GROWTH_MIN_BYTES = 100 * 1024 ** 2;
/** Mesures quotidiennes gardées 400 jours (une année de comparaison). */
export const STATS_KEEP_DAYS = 400;
/** Nuits manquées tolérées pour comparer à 7 ou 30 jours : une mesure plus vieille ne dirait plus « en 7 jours » (C14-098). */
const STATS_GAP_DAYS = 3;

const rows = async <T>(dbx: DB, q: ReturnType<typeof sql>) => (await dbx.execute(q)).rows as T[];
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
/** Expressions attendues (migration 0121, altair_enable_tenant_rls), comparées sans espaces ni parenthèses extérieures. */
const norm = (v: string | null | undefined) =>
  (v ?? "")
    .replace(/\s+/g, "")
    .replace(/^\((.*)\)$/, "$1")
    .replace(/;$/, "");
const TENANT_EXPR = "organization_id=altair_current_org()";
const CURRENT_ORG_SRC = norm("SELECT nullif(current_setting('app.org_id', true), '')::uuid");

/** Problèmes de cloisonnement, lus dans le catalogue PostgreSQL (aucune donnée lue). */
export async function isolationProblems(dbx: DB = defaultDb): Promise<string[]> {
  const exempt = Object.keys(RLS_EXEMPT);
  const out: string[] = [];
  const tables = await rows<{ t: string; rls: boolean }>(
    dbx,
    sql`
    SELECT c.relname AS t, c.relrowsecurity AS rls FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
      AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'organization_id' AND NOT a.attisdropped)`,
  );
  const policies = await rows<{
    t: string;
    name: string;
    permissive: string;
    roles: string[] | string;
    qual: string | null;
    wcheck: string | null;
    cmd: string;
  }>(
    dbx,
    sql`
    SELECT tablename AS t, policyname AS name, permissive, roles::text[] AS roles, qual, with_check AS wcheck, cmd FROM pg_policies WHERE schemaname = 'public'`,
  );
  for (const t of tables) {
    if (exempt.includes(t.t)) continue;
    if (!t.rls) {
      out.push(`${t.t} : cloisonnement désactivé`);
      continue;
    }
    const mine = policies.filter((p) => p.t === t.t);
    const iso = mine.find((p) => p.name === "tenant_isolation");
    const roles = Array.isArray(iso?.roles)
      ? iso.roles
      : String(iso?.roles ?? "")
          .replace(/[{}]/g, "")
          .split(",");
    if (!iso) out.push(`${t.t} : politique tenant_isolation absente`);
    else if (
      // Audit ChatGPT SEC-10 (v0.566) : expression exacte, pas seulement « cite la fonction ».
      norm(iso.qual) !== TENANT_EXPR ||
      norm(iso.wcheck) !== TENANT_EXPR ||
      roles.join(",") !== "altair_tenant" ||
      iso.cmd !== "ALL" ||
      iso.permissive !== "PERMISSIVE"
    )
      out.push(`${t.t} : politique tenant_isolation modifiée`);
    for (const p of mine)
      if (p.name !== "tenant_isolation") out.push(`${t.t} : politique supplémentaire « ${p.name} »`);
  }
  const [role] = await rows<{ super: boolean; bypass: boolean }>(
    dbx,
    sql`SELECT rolsuper AS super, rolbypassrls AS bypass FROM pg_roles WHERE rolname = 'altair_tenant'`,
  );
  if (!role) out.push("rôle altair_tenant absent");
  else if (role.super || role.bypass) out.push("rôle altair_tenant autorisé à contourner le cloisonnement");
  const fns = await rows<{ src: string; secdef: boolean }>(
    dbx,
    sql`SELECT prosrc AS src, prosecdef AS secdef FROM pg_proc WHERE proname = 'altair_current_org' AND pronamespace = 'public'::regnamespace`,
  );
  if (!fns.length) out.push("fonction altair_current_org absente");
  else if (fns.length > 1 || norm(fns[0]!.src) !== CURRENT_ORG_SRC || fns[0]!.secdef)
    out.push("fonction altair_current_org modifiée");
  return out;
}

/**
 * HX-23 (v0.612) : gardes des registres. Le rôle propriétaire de la base (planificateur, migrations) peut désactiver un
 * déclencheur ; les pages, elles, passent sous `altair_tenant` qui n'est pas propriétaire et ne le peut pas. Ce contrôle,
 * lancé à chaque passe du planificateur, signale tout déclencheur de garde ALTAIR désactivé et tout registre auquel il
 * manque une de ses gardes : modification, suppression, vidage (C14-095 : une seule des deux premières suffisait).
 */
export const GUARDED_REGISTRIES = [
  "audit_log",
  "temperature_readings",
  "reception_controls",
  "cleaning_records",
  "checklist_runs",
  "oil_checks",
  "product_temperatures",
  "trace_labels",
  "thermometer_checks",
  "haccp_corrective_actions",
  "stock_expiry_lots",
  "haccp_pms_versions",
  "haccp_establishment_archives",
  "haccp_sealed_archives",
  "equipment_threshold_changes",
  "haccp_import_batches",
  "haccp_imported_records",
  "checklist_run_photos",
  "cleaning_record_photos",
  "kitchen_labels",
  "product_temperature_points",
  "reception_control_lines",
  "reception_control_photos",
  "trace_label_photos",
  "trace_label_outcomes",
  "staff_meals",
  "task_completions",
  "maintenance_interventions",
  "lab_documents",
  "lab_visits",
  "pest_control_documents",
  "pest_control_visits",
  "duerp_versions",
  "clock_events",
  "sensitive_views",
  "file_downloads",
  "credit_request_lines",
  "credit_requests",
  "dish_quality_checks",
  "inventories",
  "inventory_lines",
  "purchase_order_lines",
  "purchase_orders",
  "stock_losses",
  "stock_transfer_lines",
  "stock_transfers",
] as const;

/**
 * Tables protégées sur deux gestes seulement (le troisième est permis par le logiciel). Absentes de la liste, elles pouvaient
 * perdre leur garde sans que personne ne soit prévenu : accidents, factures d'achat, ventes (C14-125). Un test compare ces
 * deux listes aux gardes posées par les migrations.
 */
export const PARTLY_GUARDED: Record<string, readonly GuardEvent[]> = {
  expense_entries: [16, 32],
  incidents: [8, 32],
  maintenance_invoices: [8, 32],
  maintenance_issues: [8, 32],
  maintenance_quotes: [8, 32],
  purchase_invoice_lines: [16, 32],
  purchase_invoices: [16, 32],
  sales_entries: [16, 32],
  sales_payments: [16, 32],
};

const GUARD_EVENTS = [
  [16, "la modification"],
  [8, "la suppression"],
  [32, "le vidage"],
] as const;
type GuardEvent = (typeof GUARD_EVENTS)[number][0];
/** Déclencheur qui met en forme les adresses et téléphones : il ne protège rien. */
/** `altair_mark_change` note les modifications (ADR-430) : il ne refuse rien et ne doit pas cacher une garde perdue. */
const NOT_A_GUARD = ["altair_normalize_contacts", "altair_mark_change"];

export async function registryGuardProblems(dbx: DB = defaultDb): Promise<string[]> {
  const trig = await rows<{ t: string; name: string; enabled: string; fn: string; type: number }>(
    dbx,
    sql`
    SELECT c.relname AS t, g.tgname AS name, g.tgenabled::text AS enabled, f.proname AS fn, g.tgtype::int AS type
    FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid JOIN pg_proc f ON f.oid = g.tgfoid
    WHERE c.relnamespace = 'public'::regnamespace AND NOT g.tgisinternal AND f.proname LIKE 'altair\_%'`,
  );
  const out: string[] = [];
  // « D » : désactivé ; « R » : actif seulement en réplication, donc jamais ici.
  const active = (g: (typeof trig)[number]) => g.enabled !== "D" && g.enabled !== "R";
  for (const g of trig) if (!active(g)) out.push(`${g.t} : garde « ${g.name} » désactivée`);
  // tgtype : 8 = DELETE, 16 = UPDATE, 32 = TRUNCATE.
  const expected: [string, readonly GuardEvent[]][] = [
    ...GUARDED_REGISTRIES.map((t): [string, readonly GuardEvent[]] => [t, GUARD_EVENTS.map(([bit]) => bit)]),
    ...Object.entries(PARTLY_GUARDED),
  ];
  for (const [t, bits] of expected) {
    const mine = trig.filter((g) => g.t === t && !NOT_A_GUARD.includes(g.fn) && active(g));
    const missing = GUARD_EVENTS.filter(([bit]) => bits.includes(bit) && !mine.some((g) => (g.type & bit) !== 0)).map(
      ([, name]) => name,
    );
    if (missing.length) out.push(`${t} : aucune garde active contre ${missing.join(" ni ")}`);
  }
  return out;
}

/** Étape du planificateur : lève une erreur (signal de vie en échec, porteur prévenu) si une garde manque. */
export async function runRegistryGuardCheck(dbx: DB = defaultDb): Promise<number> {
  const problems = await withoutTenant(() => registryGuardProblems(dbx));
  if (problems.length)
    throw new Error(
      `Gardes des registres : ${pluriel(problems.length, "problème")} : ${problems.slice(0, 5).join(" ; ")}`,
    );
  return GUARDED_REGISTRIES.length + Object.keys(PARTLY_GUARDED).length;
}

/** Croissance anormale sur 7 jours, d'après les mesures quotidiennes. */
export function growthWarnings(today: { t: string; bytes: number }[], weekAgo: Map<string, number>): string[] {
  const out: string[] = [];
  for (const t of today) {
    const before = weekAgo.get(t.t);
    if (before === undefined) continue;
    const delta = t.bytes - before;
    if (delta >= GROWTH_ALERT_BYTES) out.push(`${t.t} : +${Math.round(delta / 1024 ** 2)} Mo en 7 jours`);
    else if (t.bytes >= GROWTH_MIN_BYTES && before > 0 && t.bytes >= before * GROWTH_FACTOR)
      out.push(`${t.t} : taille × ${Math.floor(t.bytes / before)} en 7 jours`);
  }
  return out;
}

/** Contrôle de la nuit (planificateur). Lève une erreur si le cloisonnement est abîmé, après avoir enregistré le contrôle. */
export async function runDbGuard(
  now = new Date(),
  opts: { hour?: number; force?: boolean } = {},
  dbx: DB = defaultDb,
  env: Record<string, string | undefined> = process.env,
) {
  if (!opts.force && (opts.hour ?? DB_GUARD_HOUR) < DB_GUARD_HOUR) return null;
  return withoutTenant(async () => {
    const G = schema.dbGuardRuns;
    if (!opts.force) {
      // SEC-10 : après un contrôle en échec, chaque passe recontrôle (l'alerte reste tant que rien n'est réparé).
      const [last] = await dbx.select({ at: G.checkedAt, ok: G.ok }).from(G).orderBy(desc(G.checkedAt)).limit(1);
      if (last && last.ok && now.getTime() - last.at.getTime() < 20 * 3_600_000) return null;
    }
    const t0 = Date.now();
    const problems = [...(await isolationProblems(dbx)), ...(await registryGuardProblems(dbx))];
    const warnings: string[] = [];
    const timeout = poolLimits(env).statement_timeout;
    if (!(timeout >= 1000 && timeout <= 120_000)) warnings.push(`délai des requêtes hors bornes (${timeout} ms)`);
    const sizes = await rows<{ t: string; bytes: string; rows: string }>(
      dbx,
      sql`
      SELECT c.relname AS t, pg_total_relation_size(c.oid)::bigint AS bytes, greatest(coalesce(s.n_live_tup, 0), c.reltuples::bigint, 0)::bigint AS rows
      FROM pg_class c LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid
      WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND c.relname ~ '^[a-z][a-z0-9_]{0,62}$'`,
    );
    const day = isoDay(now);
    const S = schema.dbTableStats;
    for (let i = 0; i < sizes.length; i += 200) {
      await dbx
        .insert(S)
        .values(
          sizes.slice(i, i + 200).map((s) => ({ day, tableName: s.t, bytes: Number(s.bytes), rows: Number(s.rows) })),
        )
        .onConflictDoUpdate({
          target: [S.day, S.tableName],
          set: { bytes: sql`excluded.bytes`, rows: sql`excluded.rows` },
        });
    }
    const weekDay = isoDay(new Date(now.getTime() - 7 * DAY_MS));
    const before = await rows<{ t: string; bytes: string }>(
      dbx,
      sql`
      SELECT DISTINCT ON (table_name) table_name AS t, bytes FROM db_table_stats WHERE day <= ${weekDay}::date AND day > ${weekDay}::date - ${STATS_GAP_DAYS}::int ORDER BY table_name, day DESC`,
    );
    warnings.push(
      ...growthWarnings(
        sizes.map((s) => ({ t: s.t, bytes: Number(s.bytes) })),
        new Map(before.map((b) => [b.t, Number(b.bytes)])),
      ),
    );
    await dbx.execute(
      sql`DELETE FROM db_table_stats WHERE day < ${isoDay(new Date(now.getTime() - STATS_KEEP_DAYS * DAY_MS))}::date`,
    );
    // Après un échec, chaque passe recontrôle (toutes les 15 minutes) : les contrôles sont gardés aussi longtemps que les mesures.
    await dbx.delete(G).where(lt(G.checkedAt, new Date(now.getTime() - STATS_KEEP_DAYS * DAY_MS)));
    const bytes = sizes.reduce((a, s) => a + Number(s.bytes), 0);
    await dbx.insert(G).values({
      checkedAt: now,
      ok: problems.length === 0,
      problems,
      warnings,
      tables: sizes.length,
      bytes,
      durationMs: Date.now() - t0,
    });
    if (problems.length)
      throw new Error(
        `Garde de la base : ${pluriel(problems.length, "problème")} à réparer : ${problems.slice(0, 5).join(" ; ")}`,
      );
    return { problems, warnings, tables: sizes.length };
  });
}

/** Ligne de la supervision de la plateforme : dernier contrôle de la nuit. */
export async function dbGuardCheck(dbx: DB = defaultDb, now: Date = new Date()): Promise<Check> {
  const label = "Cloisonnement, registres et croissance de la base";
  try {
    const [last] = await withoutTenant(async () =>
      dbx.select().from(schema.dbGuardRuns).orderBy(desc(schema.dbGuardRuns.checkedAt)).limit(1),
    );
    if (!last)
      return {
        code: "garde_base",
        label,
        status: "inconnu",
        detail: "Pas encore contrôlé (chaque nuit à partir de 4 h).",
      };
    const old = now.getTime() - last.checkedAt.getTime() > 2 * DAY_MS;
    if (!last.ok) return { code: "garde_base", label, status: "panne", detail: last.problems.slice(0, 3).join(" ; ") };
    if (old)
      return { code: "garde_base", label, status: "attention", detail: "Dernier contrôle il y a plus de 2 jours." };
    if (last.warnings.length)
      return { code: "garde_base", label, status: "attention", detail: last.warnings.slice(0, 3).join(" ; ") };
    return {
      code: "garde_base",
      label,
      status: "ok",
      detail: `Cloisonnement intact sur toutes les tables, registres protégés, ${last.tables} tables mesurées.`,
    };
  } catch {
    return { code: "garde_base", label, status: "inconnu", detail: "Contrôle illisible." };
  }
}

/** Page Santé : derniers contrôles et plus fortes croissances sur 7 et 30 jours. */
export async function dbGuardOverview(userId: string, dbx: DB = defaultDb) {
  await assertDbAdmin(userId, dbx);
  return withoutTenant(async () => {
    const runs = await dbx.select().from(schema.dbGuardRuns).orderBy(desc(schema.dbGuardRuns.checkedAt)).limit(7);
    const latest = await rows<{ day: string }>(dbx, sql`SELECT max(day)::text AS day FROM db_table_stats`);
    const last = latest[0]?.day ?? null;
    const growth = last
      ? await rows<{ t: string; bytes: string; w: string | null; m: string | null }>(
          dbx,
          sql`
      SELECT s.table_name AS t, s.bytes,
        (SELECT x.bytes FROM db_table_stats x WHERE x.table_name = s.table_name AND x.day <= s.day - 7 AND x.day > s.day - 7 - ${STATS_GAP_DAYS}::int ORDER BY x.day DESC LIMIT 1) AS w,
        (SELECT x.bytes FROM db_table_stats x WHERE x.table_name = s.table_name AND x.day <= s.day - 30 AND x.day > s.day - 30 - ${STATS_GAP_DAYS}::int ORDER BY x.day DESC LIMIT 1) AS m
      FROM db_table_stats s WHERE s.day = ${last}::date`,
        )
      : [];
    const top = growth
      .map((g) => ({
        table: g.t,
        bytes: Number(g.bytes),
        week: g.w === null ? null : Number(g.bytes) - Number(g.w),
        month: g.m === null ? null : Number(g.bytes) - Number(g.m),
      }))
      .sort((a, b) => (b.week ?? -1) - (a.week ?? -1) || b.bytes - a.bytes)
      .slice(0, 10);
    return { runs, top, statsDay: last };
  });
}
