/**
 * Chiffres clés pour un acquéreur ou un investisseur (lot A « rachat », v0.661) : Admin ALTAIR › Clients › Chiffres clés.
 * Tout est calculé à l'affichage depuis la base, sans saisie ni valeur inventée :
 * - comptes : organisations réelles (ni démonstration ni test interne), établissements, personnes rattachées ;
 * - inscriptions par mois (y compris les comptes supprimés depuis : ils comptent dans la rétention) ;
 * - activité : un compte (ou une personne) est « actif » sur une période s'il a fait au moins une action enregistrée
 *   au journal d'audit, hors inscription, connexions, automatismes (`AUTOMATIC_SOURCES`), gestes de personnes extérieures
 *   (`OUTSIDE_ACTIONS`) et assistance ALTAIR ;
 * - rétention par cohorte mensuelle : part des comptes inscrits le mois M encore actifs le mois M+1, M+3, M+6
 *   (null = mois pas encore terminé, affiché « Donnée manquante » : un mois entamé donnait un taux trop bas) ;
 * - usage par module sur 30 jours, d'après la famille de l'action (`employee.create` → RH & Planning).
 * Traverse toutes les organisations : réservé au super-administrateur, lu hors cloisonnement (withoutTenant).
 */
import { fmtDateTime } from "@/lib/format/date-heure";
import { sql } from "drizzle-orm";
import { db as defaultDb, type DB } from "@/lib/db/pool";
import { PURGED_SIGNUP_NAME } from "@/lib/platform/client-filters";
import { withoutTenant } from "@/lib/db/tenant";
import { personOf, tabletPeopleJoin } from "@/lib/services/account/tablet-people";
import { assertPlatformAdmin } from "@/lib/services/platform/platform";

export const DATA_ROOM_MODULES = [
  "HACCP",
  "RH & Planning",
  "Achats",
  "Administratif",
  "Finance",
  "Marketing",
  "Maintenance",
  "Autre",
] as const;
export type DataRoomModule = (typeof DATA_ROOM_MODULES)[number];

/** Familles d'actions du journal (avant le premier point) par module. Une famille absente compte dans « Autre ». */
const FAMILIES: Record<Exclude<DataRoomModule, "Autre">, readonly string[]> = {
  HACCP: [
    "haccp",
    "haccp_corrective",
    "haccp_day_settings",
    "haccp_dossier",
    "haccp_pms",
    "temperature",
    "temperature_sensor",
    "thermometer",
    "product_temp",
    "product_temperature",
    "cleaning",
    "cleaning_task",
    "cleaning_zone",
    "cooling",
    "cooling_method",
    "oil_check",
    "kitchen_label",
    "trace",
    "trace_label",
    "allergen_page",
    "reception_control",
    "pest_contract",
    "pest_doc",
    "pest_visit",
    "lab_contract",
    "lab_doc",
    "lab_visit",
    "checklist",
    "checklist_template",
    "logbook",
    "staff_meal",
    "dish_quality",
  ],
  "RH & Planning": [
    "employee",
    "employer",
    "planning",
    "shift",
    "shift_template",
    "absence",
    "absence_request",
    "leave",
    "clock",
    "contract",
    "payroll",
    "payslip_batch",
    "dpae",
    "hour_bank",
    "signature",
    "transport",
    "challenge",
    "rh",
    "document",
    "contract_trame",
  ],
  Administratif: [
    "administratif",
    "directory_contact",
    "job_sheet",
    "sales_guide",
    "sales_quiz",
    "objective_sending",
    "register",
    "safety_device",
    "safety_training",
    "accident",
    "accident_stop",
    "duerp",
    "posting",
    "compliance",
    "compliance_item",
    "regulatory_profile",
    "regulatory_obligation",
  ],
  Achats: [
    "supplier",
    "supplier_offer",
    "supplier_payment_notice",
    "purchase_budget",
    "purchase_cart",
    "purchase_family",
    "purchase_invoice",
    "purchase_credit_note",
    "purchase_item",
    "purchase_order",
    "purchase_order_group",
    "purchase_settings",
    "product",
    "stock",
    "stock_transfer",
    "inventory",
    "recipe",
    "recipe_category",
    "price_list",
    "price_list_inbox",
    "price_request",
    "credit_request",
    "credit_receipt",
    "order_template",
    "loss",
    "invoice_label",
    "fee_rule",
  ],
  Finance: [
    "pennylane",
    "sales",
    "sales_history",
    "cashpad",
    "bank",
    "bank_account",
    "bank_rule",
    "bank_tx",
    "budget",
    "cash_count",
    "cash_plan",
    "cash_withdrawal",
    "expense",
    "forecast_event",
    "investment",
    "treasury_settings",
    "period",
    "intercompany",
    "holding",
    "express_count",
    "waiter_closing",
    "asset",
    "report",
    "calendar",
  ],
  Marketing: [
    "review",
    "review_platform",
    "social",
    "google",
    "google_post",
    "google_photo",
    "pdf_studio",
    "campaign",
    "marketing",
    "marketing_file",
    "media",
    "seo",
    "ads",
    "lead",
    "loyalty",
    "customer",
    "reservation",
    "reservation_exception",
    "reservation_service",
    "group_booking",
    "group_campaign",
    "waitlist",
    "whatsapp",
    "xiaohongshu",
    "xiaohongshu_post",
    "studio",
    "floor_room",
    "set_menu",
  ],
  Maintenance: [
    "equipment",
    "maintenance_intervention",
    "maintenance_invoice",
    "maintenance_issue",
    "maintenance_quote",
    "quote",
  ],
};
const BY_FAMILY = new Map<string, DataRoomModule>(
  Object.entries(FAMILIES).flatMap(([m, fams]) => fams.map((f) => [f, m as DataRoomModule] as const)),
);

/** Gestes d'une famille générale qui appartiennent pourtant à un module (C14-102). */
const BY_ACTION: Record<string, DataRoomModule> = {
  "onboarding.employees_import": "RH & Planning",
  "onboarding.suppliers_import": "Achats",
  "onboarding.menu_from_sales": "Achats",
  "integration.partner_bookings": "Marketing",
  "integration.club_groupes": "Marketing",
};

/** Module d'une action du journal d'audit (`purchase_order.send` → Achats). */
export function moduleOfAction(action: string): DataRoomModule {
  return BY_ACTION[action] ?? BY_FAMILY.get(action.split(".")[0] ?? "") ?? "Autre";
}

/** Familles qui ne disent rien de l'usage réel (connexions, plateforme, notifications) : hors activité. */
export const NOT_ACTIVITY = [
  "auth",
  "session",
  "platform",
  "notification",
  "privacy",
  "user",
  "account",
  "billing",
] as const;

/**
 * Écrites par l'inscription elle-même ou par le réglage du compte : ouvrir un compte n'est pas s'en servir. Sans cette liste,
 * tout inscrit passait pour actif et avait « déjà » sa première action enregistrée (C14-065).
 */
export const SETUP_ACTIONS = [
  "organization.create",
  "organization.module_packs",
  "organization.onboarding_dismiss",
  "organization.closure_request",
  "organization.closure_cancel",
  "organization.closure_reminder",
  "company.create",
  "establishment.create",
  "establishment.prefill_siret",
  "establishment.ape_naf2025",
  "onboarding.step_skip",
  "onboarding.step_unskip",
] as const;

/**
 * Origines du journal qui sont des automatismes : la tâche de fond (`systeme`) et les rappels envoyés à heure fixe
 * (`planificateur`). Aucune n'est le geste d'une personne (C14-134).
 */
export const AUTOMATIC_SOURCES = ["systeme", "planificateur"] as const;
const automaticList = sql.raw(AUTOMATIC_SOURCES.map((s) => `'${s}'`).join(","));

/**
 * Gestes faits sans compte par une personne extérieure (client, fournisseur, prestataire, inspecteur) ou par un capteur :
 * écrits chez le restaurant, ils ne disent pas qu'il se sert d'ALTAIR (C14-135). Faits par l'équipe, les mêmes comptent.
 */
export const OUTSIDE_ACTIONS = [
  "customer.consent",
  "loyalty.card_create",
  "reservation.status",
  "campaign.unsubscribe",
  "campaign.tracking_off",
  "price_request.answer",
  "pest_visit.sign",
  "haccp.share_access",
  "compliance.share_access",
  "administratif.share_access",
  "administratif.dossier",
  "rh.share_access",
  "rh.inspection_dossier",
  "temperature.sensor_record",
] as const;

/** Canal d'une écriture du journal, les automatismes réunis sous `systeme` : un seul « Automatique » à l'écran. */
export function auditChannel(table: "l" | "audit_log") {
  const l = sql.raw(table);
  return sql`CASE WHEN ${l}.source IN (${automaticList}) THEN 'systeme' ELSE ${l}.source END`;
}

/**
 * Lignes du journal d'audit qui comptent comme usage réel d'un restaurant. La réponse d'ALTAIR à une demande est écrite chez
 * le client : elle le faisait passer pour actif (C14-044), comme son message classé sans réponse (C14-136).
 * Avant le 02/12/2026, l'origine n'était pas notée : une action signée par une personne compte, une action sans auteur est
 * un automatisme.
 */
export function usageReel(table: "l" | "audit_log") {
  const l = sql.raw(table);
  return sql`(${l}.source NOT IN ('assistance', ${automaticList}) OR (${l}.source IS NULL AND ${l}.user_id IS NOT NULL))
    AND NOT (${l}.user_id IS NULL AND ${l}.action IN (${sql.raw(OUTSIDE_ACTIONS.map((a) => `'${a}'`).join(","))}))
    AND ${l}.action NOT IN ('feedback.answer', 'feedback.close_without_answer', ${sql.raw(SETUP_ACTIONS.map((a) => `'${a}'`).join(","))})
    AND split_part(${l}.action, '.', 1) NOT IN (${sql.raw(NOT_ACTIVITY.map((f) => `'${f}'`).join(","))})`;
}

/** Taux de rétention d'une cohorte : null si aucun compte ou si le mois visé n'est pas terminé. */
export function retentionRate(cohortSize: number, activeThen: number, reached: boolean): number | null {
  if (!reached || cohortSize <= 0) return null;
  return Math.round((activeThen / cohortSize) * 1000) / 10;
}

export const RETENTION_OFFSETS = [1, 3, 6] as const;

/** Mois (AAAA-MM) décalé de n mois. */
export function addMonths(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/**
 * Départs par mois : part des comptes ouverts au 1er du mois ; null quand aucun compte n'était ouvert. `sameMonth` : comptes
 * inscrits et partis le même mois, hors du taux mais jamais passés sous silence (C14-103).
 */
export function churnByMonth(
  accounts: { joined: string; left: string | null }[],
  months: readonly string[],
): { month: string; openAtStart: number; left: number; sameMonth: number; rate: number | null }[] {
  return months.map((month) => {
    const open = accounts.filter((a) => a.joined < month && (a.left === null || a.left >= month)).length;
    const left = accounts.filter((a) => a.joined < month && a.left === month).length;
    const sameMonth = accounts.filter((a) => a.joined === month && a.left === month).length;
    return { month, openAtStart: open, left, sameMonth, rate: open ? Math.round((left / open) * 1000) / 10 : null };
  });
}

export type DataRoom = {
  generatedAt: Date;
  accounts: {
    open: number;
    suspended: number;
    deleted: number;
    closing: number;
    establishments: number;
    people: number;
  };
  active: { orgs7: number; orgs30: number; people7: number; people30: number };
  /** 12 dernières semaines (lundi, heure de Paris), de la plus ancienne à la plus récente. */
  weekly: { week: string; orgs: number; people: number; actions: number }[];
  /** Inscriptions par mois, 12 derniers mois. */
  signups: { month: string; n: number }[];
  /** Cohortes mensuelles (12 derniers mois) : taille et rétention à M+1, M+3, M+6. */
  cohorts: { month: string; size: number; retention: (number | null)[] }[];
  /** Parcours des inscriptions en ligne des 90 derniers jours : du formulaire à l'usage régulier. */
  funnel: { key: string; label: string; n: number }[];
  /** Départs par mois (12 derniers mois) : fermetures demandées ou comptes supprimés, part des comptes ouverts au 1er. */
  churn: { month: string; openAtStart: number; left: number; sameMonth: number; rate: number | null }[];
  /** Usage par module sur 30 jours : comptes distincts et nombre d'actions. */
  modules: { module: DataRoomModule; orgs: number; actions: number }[];
};

type Row = Record<string, unknown>;
const rows = async (dbx: DB, q: ReturnType<typeof sql>) => (await dbx.execute(q)).rows as Row[];
const n = (v: unknown) => Number(v ?? 0);

export async function dataRoom(adminUserId: string, dbx: DB = defaultDb, now: Date = new Date()): Promise<DataRoom> {
  await assertPlatformAdmin(adminUserId, dbx);
  // Lecture de toutes les organisations : console du super-administrateur (voir l'en-tête).
  return withoutTenant(async () => {
    // Une inscription jamais confirmée puis effacée n'a jamais été un client (C14-004) : comptée dans le parcours seulement.
    const accountsOnly = sql`o.is_demo = false AND o.is_test = false`;
    const real = sql`${accountsOnly} AND o.name <> ${PURGED_SIGNUP_NAME}`;
    const t = (d: number) => new Date(now.getTime() - d * 86_400_000);

    const [acc] = await rows(
      dbx,
      sql`SELECT
        count(*) FILTER (WHERE o.deleted_at IS NULL)::int AS open,
        -- Comme la page Clients : un client dont la suppression est prévue compte une fois, dans les fermetures (C14-240).
        count(*) FILTER (WHERE o.deleted_at IS NULL AND o.suspended_at IS NOT NULL AND o.closure_requested_at IS NULL)::int AS suspended,
        count(*) FILTER (WHERE o.deleted_at IS NOT NULL)::int AS deleted,
        count(*) FILTER (WHERE o.deleted_at IS NULL AND o.closure_requested_at IS NOT NULL)::int AS closing,
        (SELECT count(*)::int FROM establishments e JOIN organizations o2 ON o2.id = e.organization_id
          WHERE o2.is_demo = false AND o2.is_test = false AND o2.deleted_at IS NULL AND o2.name <> ${PURGED_SIGNUP_NAME}) AS establishments,
        (SELECT count(DISTINCT m.user_id)::int FROM memberships m JOIN organizations o3 ON o3.id = m.organization_id
          JOIN users u3 ON u3.id = m.user_id
          -- Ni une inscription effacée, ni un compte désactivé (salarié parti) : ce ne sont plus des personnes rattachées (C14-078).
          WHERE o3.is_demo = false AND o3.is_test = false AND o3.deleted_at IS NULL AND o3.name <> ${PURGED_SIGNUP_NAME}
            AND u3.disabled_at IS NULL) AS people
      FROM organizations o WHERE ${real}`,
    );
    // Le journal est lu une seule fois (cinq auparavant) et d'abord réduit : un nombre par restaurant, compte, action et origine
    // dans chaque tranche entre deux bornes (mois et semaines de Paris, 7 et 30 derniers jours). Tout le reste se compte sur ces
    // quelques milliers de lignes : 2 s avec quatre millions de lignes au journal avant (C12-012).
    const usage = sql`
      WITH b AS (
        SELECT array_agg(DISTINCT x ORDER BY x) AS starts FROM (
          SELECT (date_trunc('month', ${now}::timestamptz AT TIME ZONE 'Europe/Paris') - make_interval(months => i)) AT TIME ZONE 'Europe/Paris' AS x
          FROM generate_series(-1, 12) i
          UNION ALL SELECT (date_trunc('week', ${now}::timestamptz AT TIME ZONE 'Europe/Paris') - make_interval(weeks => i)) AT TIME ZONE 'Europe/Paris'
          FROM generate_series(-1, 13) i
          UNION ALL SELECT ${t(7)}::timestamptz UNION ALL SELECT ${t(30)}::timestamptz) s
      ), l AS (
        SELECT g.*, b.starts[g.k] AS at
        FROM (SELECT organization_id, user_id, action, source, width_bucket(created_at, b.starts) AS k, count(*) AS n
          FROM audit_log, b WHERE created_at >= b.starts[1] GROUP BY 1, 2, 3, 4, 5) g, b
      ), a AS MATERIALIZED (
        SELECT l.organization_id AS org, ${personOf("l")} AS person, l.action, l.at, l.n
        FROM l JOIN organizations o ON o.id = l.organization_id ${tabletPeopleJoin("l")}
        WHERE ${real} AND ${usageReel("l")}
      )`;
    const read = await dbx.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL work_mem = '64MB'`);
      const [r] = (
        await tx.execute(sql`${usage}
        SELECT
          (SELECT to_json(x) FROM (SELECT
            count(DISTINCT org) FILTER (WHERE at >= ${t(7)})::int AS orgs7,
            count(DISTINCT org)::int AS orgs30,
            count(DISTINCT person) FILTER (WHERE at >= ${t(7)})::int AS people7,
            count(DISTINCT person)::int AS people30
          FROM a WHERE at >= ${t(30)}) x) AS act,
          (SELECT json_agg(x) FROM (SELECT to_char(date_trunc('week', at AT TIME ZONE 'Europe/Paris'), 'YYYY-MM-DD') AS week,
            count(DISTINCT org)::int AS orgs, count(DISTINCT person)::int AS people, sum(n)::int AS actions
          FROM a WHERE at >= ${t(7 * 13)} GROUP BY 1) x) AS weekly,
          (SELECT json_agg(x) FROM (SELECT DISTINCT to_char(at AT TIME ZONE 'Europe/Paris', 'YYYY-MM') AS month, org FROM a) x) AS monthly,
          (SELECT json_agg(x) FROM (SELECT action, org, sum(n)::int AS actions FROM a WHERE at >= ${t(30)} GROUP BY 1, 2) x) AS modules,
          (SELECT to_json(x) FROM (SELECT count(*)::int AS signups,
            count(*) FILTER (WHERE confirmed)::int AS confirmed,
            count(*) FILTER (WHERE confirmed AND chosen)::int AS chosen,
            count(*) FILTER (WHERE confirmed AND chosen AND used)::int AS used,
            count(*) FILTER (WHERE confirmed AND chosen AND used AND recent)::int AS recent
          FROM (
            SELECT o.name <> ${PURGED_SIGNUP_NAME} AND NOT EXISTS (
                SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id
                WHERE m.organization_id = o.id AND m.role = 'owner' AND u.email_verification_pending) AS confirmed,
              o.modules_chosen_at IS NOT NULL AS chosen,
              EXISTS (SELECT 1 FROM a WHERE a.org = o.id) AS used,
              EXISTS (SELECT 1 FROM a WHERE a.org = o.id AND a.at >= ${t(7)}) AS recent
            FROM organizations o WHERE ${accountsOnly} AND o.created_via = 'inscription' AND o.created_at > ${t(90)}
          ) s) x) AS fun`)
      ).rows as { act: Row; weekly: Row[] | null; monthly: Row[] | null; modules: Row[] | null; fun: Row }[];
      return r!;
    });
    const act = read.act,
      fun = read.fun,
      weeklyRows = read.weekly ?? [],
      monthlyActive = read.monthly ?? [],
      moduleRows = read.modules ?? [];
    const signupRows = await rows(
      dbx,
      sql`SELECT to_char(date_trunc('month', o.created_at AT TIME ZONE 'Europe/Paris'), 'YYYY-MM') AS month,
        count(*)::int AS n, array_agg(o.id::text) AS ids
      FROM organizations o WHERE ${real} GROUP BY 1 ORDER BY 1`,
    );
    const lifeRows = await rows(
      dbx,
      sql`SELECT to_char(o.created_at AT TIME ZONE 'Europe/Paris', 'YYYY-MM') AS joined,
        to_char(coalesce(o.closure_requested_at, o.deleted_at) AT TIME ZONE 'Europe/Paris', 'YYYY-MM') AS left_month
      FROM organizations o WHERE ${real}`,
    );

    // Semaines : les 12 dernières, une ligne même vide (0 = mesuré, aucune action).
    const paris = (d: Date) => new Date(d.toLocaleString("en-US", { timeZone: "Europe/Paris" }));
    const today = paris(now);
    const monday = new Date(
      Date.UTC(today.getFullYear(), today.getMonth(), today.getDate() - ((today.getDay() + 6) % 7)),
    );
    const byWeek = new Map(weeklyRows.map((r) => [String(r.week), r]));
    const weekly = Array.from({ length: 12 }, (_, i) => {
      const d = new Date(monday.getTime() - (11 - i) * 7 * 86_400_000);
      const week = d.toISOString().slice(0, 10);
      const r = byWeek.get(week);
      return { week, orgs: n(r?.orgs), people: n(r?.people), actions: n(r?.actions) };
    });

    const thisMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
    const months = Array.from({ length: 12 }, (_, i) => addMonths(thisMonth, i - 11));
    const signupBy = new Map(signupRows.map((r) => [String(r.month), r]));
    const activeBy = new Map<string, Set<string>>();
    for (const r of monthlyActive) {
      const s = activeBy.get(String(r.month)) ?? new Set<string>();
      s.add(String(r.org));
      activeBy.set(String(r.month), s);
    }
    const cohorts = months.map((month) => {
      const ids = (signupBy.get(month)?.ids as string[] | undefined) ?? [];
      return {
        month,
        size: ids.length,
        retention: RETENTION_OFFSETS.map((k) => {
          const target = addMonths(month, k);
          const set = activeBy.get(target);
          return retentionRate(ids.length, set ? ids.filter((id) => set.has(id)).length : 0, target < thisMonth);
        }),
      };
    });

    const modAgg = new Map<DataRoomModule, { orgs: Set<string>; actions: number }>();
    for (const r of moduleRows) {
      const m = moduleOfAction(String(r.action));
      const cur = modAgg.get(m) ?? { orgs: new Set<string>(), actions: 0 };
      cur.orgs.add(String(r.org));
      cur.actions += n(r.actions);
      modAgg.set(m, cur);
    }

    return {
      generatedAt: now,
      accounts: {
        open: n(acc?.open),
        suspended: n(acc?.suspended),
        deleted: n(acc?.deleted),
        closing: n(acc?.closing),
        establishments: n(acc?.establishments),
        people: n(acc?.people),
      },
      active: { orgs7: n(act?.orgs7), orgs30: n(act?.orgs30), people7: n(act?.people7), people30: n(act?.people30) },
      weekly,
      signups: months.map((month) => ({ month, n: n(signupBy.get(month)?.n) })),
      cohorts,
      funnel: [
        { key: "inscrits", label: "Inscriptions en ligne", n: n(fun?.signups) },
        { key: "confirmes", label: "Compte ouvert (adresse confirmée si demandé)", n: n(fun?.confirmed) },
        { key: "modules", label: "Modules choisis", n: n(fun?.chosen) },
        { key: "premiere", label: "Première action enregistrée", n: n(fun?.used) },
        { key: "actifs", label: "Encore actifs ces 7 derniers jours", n: n(fun?.recent) },
      ],
      churn: churnByMonth(
        lifeRows.map((r) => ({ joined: String(r.joined), left: r.left_month ? String(r.left_month) : null })),
        months,
      ),
      modules: DATA_ROOM_MODULES.map((module) => ({
        module,
        orgs: modAgg.get(module)?.orgs.size ?? 0,
        actions: modAgg.get(module)?.actions ?? 0,
      })),
    };
  });
}

/** Les mêmes chiffres en CSV (séparateur « ; », Excel français), pour une salle des données. */
export function dataRoomCsv(d: DataRoom): string {
  const L: string[] = [];
  const pct = (v: number | null) => (v === null ? "Donnée manquante" : String(v).replace(".", ","));
  L.push(`Chiffres clés ALTAIR;généré le ${fmtDateTime(d.generatedAt)}`);
  L.push("");
  L.push("Comptes;Valeur");
  L.push(`Comptes ouverts;${d.accounts.open}`);
  L.push(`Dont suspendus (hors fermetures demandées);${d.accounts.suspended}`);
  L.push(`Comptes supprimés;${d.accounts.deleted}`);
  L.push(`Fermetures demandées;${d.accounts.closing}`);
  L.push(`Établissements;${d.accounts.establishments}`);
  L.push(`Personnes rattachées;${d.accounts.people}`);
  L.push(`Comptes actifs 7 jours;${d.active.orgs7}`);
  L.push(`Comptes actifs 30 jours;${d.active.orgs30}`);
  L.push(`Personnes actives 7 jours;${d.active.people7}`);
  L.push(`Personnes actives 30 jours;${d.active.people30}`);
  L.push("");
  L.push("Semaine (lundi);Comptes actifs;Personnes actives;Actions");
  const last = <T>(list: readonly T[], x: T) => (list.at(-1) === x ? " (en cours)" : "");
  for (const w of d.weekly) L.push(`${w.week}${last(d.weekly, w)};${w.orgs};${w.people};${w.actions}`);
  L.push("");
  L.push(`Mois d'inscription;Comptes inscrits;${RETENTION_OFFSETS.map((k) => `Actifs à M+${k} (%)`).join(";")}`);
  for (const c of d.cohorts) L.push(`${c.month};${c.size};${c.retention.map(pct).join(";")}`);
  L.push("");
  L.push("Parcours des inscriptions en ligne (90 jours);Comptes");
  for (const f of d.funnel) L.push(`${f.label};${f.n}`);
  L.push("");
  L.push("Mois;Comptes ouverts au 1er;Départs;Taux de départ (%);Inscrits et partis le même mois");
  for (const c of d.churn)
    L.push(`${c.month}${last(d.churn, c)};${c.openAtStart};${c.left};${pct(c.rate)};${c.sameMonth}`);
  L.push("");
  L.push("Module (30 jours);Comptes;Actions");
  for (const m of d.modules) L.push(`${m.module};${m.orgs};${m.actions}`);
  return L.join("\r\n") + "\r\n";
}
