/**
 * Cube de données (lot 5 du chantier Base de données, v0.493, ADR-306) : Admin ALTAIR › Base de données › Cube.
 *
 * Croise deux dimensions au choix sur un sujet (activité du journal, achats commandés, relevés HACCP, heures planifiées),
 * toutes organisations, en lecture seule (même transaction READ ONLY que `db-explorer`). Les dimensions et mesures sont
 * une liste fermée d'expressions SQL écrites ici : rien de ce que tape la personne n'entre dans la requête, sauf les
 * valeurs des filtres, passées en paramètres. Tous les totaux (lignes, colonnes, général) sont calculés par PostgreSQL
 * (GROUPING SETS) : aucun montant n'est additionné en JavaScript. Aucune donnée personnelle : clients = organisations,
 * fournisseurs = entreprises, jamais de nom de salarié ou de client du restaurant.
 */
import { sql, type SQL } from "drizzle-orm";
import { db as defaultDb, type DB } from "@/lib/db/pool";
import { ROLE_LABEL, type Role } from "@/lib/auth/permissions";
import { domainLabel, domainOf } from "@/lib/platform/db-catalog";
import { Money, formatEUR, formatQuantity } from "@/lib/finance";
import { xlsxDoc } from "@/lib/reports/xlsx";
import { writeAudit } from "@/lib/services/core/audit";
import { assertDbAdmin, readOnly } from "@/lib/services/platform/db-explorer";

type Dim = { key: string; label: string; expr: SQL; display?: (v: string) => string };
/** `input` : valeur lue sur chaque ligne ; `agg` : agrégat appliqué à la colonne `mi` de la sous-requête. */
type Measure = { key: string; label: string; input: SQL; agg: SQL; kind: "nombre" | "euros" | "heures" };
type Subject = {
  key: string;
  label: string;
  hint: string;
  from: SQL;
  date: SQL;
  org: SQL;
  dims: Dim[];
  measures: Measure[];
};

const PARIS = sql.raw("'Europe/Paris'");
const DAYS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"];
const day = (v: string) => (DAYS[Number(v) - 1] ? `${v}. ${DAYS[Number(v) - 1]}` : v);
const MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const month = (v: string) => {
  const [y, m] = v.split("-");
  return MONTHS[Number(m) - 1] ? `${MONTHS[Number(m) - 1]} ${y}` : v;
};
const CHANNEL: Record<string, string> = {
  web: "Site",
  systeme: "Automatique",
  assistance: "Assistance ALTAIR",
  tablette: "Tablette",
};
const VERB: Record<string, string> = {
  create: "Création",
  update: "Modification",
  delete: "Suppression",
  cancel: "Annulation",
  archive: "Archivage",
  login: "Connexion",
};

const common = (date: SQL): Dim[] => [
  { key: "client", label: "Client", expr: sql`coalesce(o.name, 'Plateforme')` },
  { key: "mois", label: "Mois", expr: sql`to_char(${date} AT TIME ZONE ${PARIS}, 'YYYY-MM')`, display: month },
  { key: "jour", label: "Jour de la semaine", expr: sql`to_char(${date} AT TIME ZONE ${PARIS}, 'ID')`, display: day },
  { key: "etablissement", label: "Restaurant", expr: sql`coalesce(e.name, 'Sans restaurant')` },
];

/** Domaine d'un type du journal (« employee » → RH et planning), calculé à partir du catalogue des tables. */
export function domainOfEntity(entityType: string): string {
  const e = entityType.toLowerCase();
  for (const t of [e, `${e}s`, e.replace(/y$/, "ies"), `${e}es`]) {
    const d = domainOf(t);
    if (d) return domainLabel(d);
  }
  if (/^(auth|platform|account|session|user|privacy|retention|db_)/.test(e)) return domainLabel("securite");
  const NAMED: Record<string, Parameters<typeof domainLabel>[0]> = {
    campaign: "clients",
    document: "outils",
    expense: "finance",
    fee_rule: "structure",
    feedback: "outils",
    integration: "outils",
    report: "finance",
  };
  if (NAMED[e]) return domainLabel(NAMED[e]);
  return "Autres";
}

function subjects(entityDomain: SQL): Subject[] {
  const auditDate = sql`l.created_at`;
  const poDate = sql`p.ordered_at`;
  const trDate = sql`r.read_at`;
  const shDate = sql`(s.date::timestamp AT TIME ZONE ${PARIS})`;
  return [
    {
      key: "activite",
      label: "Activité (journal)",
      hint: "Chaque écriture inscrite au journal « qui a fait quoi ».",
      from: sql`audit_log l LEFT JOIN organizations o ON o.id = l.organization_id LEFT JOIN establishments e ON e.id = l.establishment_id
        LEFT JOIN memberships m ON m.user_id = l.user_id AND m.organization_id = l.organization_id`,
      date: auditDate,
      org: sql`l.organization_id`,
      dims: [
        ...common(auditDate),
        { key: "domaine", label: "Domaine", expr: entityDomain },
        {
          key: "action",
          label: "Action",
          expr: sql`split_part(l.action, '.', array_length(string_to_array(l.action, '.'), 1))`,
          display: (v) => VERB[v] ?? v,
        },
        { key: "type", label: "Type de fiche", expr: sql`l.entity_type` },
        { key: "canal", label: "Canal", expr: sql`coalesce(l.source, 'non précisé')`, display: (v) => CHANNEL[v] ?? v },
        {
          key: "role",
          label: "Rôle",
          expr: sql`coalesce(m.role::text, 'aucun')`,
          display: (v) => ROLE_LABEL[v as Role] ?? (v === "aucun" ? "Système ou plateforme" : v),
        },
      ],
      measures: [
        { key: "evenements", label: "Écritures", input: sql`1`, agg: sql`count(*)`, kind: "nombre" },
        { key: "personnes", label: "Personnes", input: sql`l.user_id`, agg: sql`count(DISTINCT x.mi)`, kind: "nombre" },
      ],
    },
    {
      key: "achats",
      label: "Achats commandés",
      hint: "Commandes fournisseurs envoyées (hors annulées), à la date d'envoi.",
      from: sql`purchase_orders p LEFT JOIN organizations o ON o.id = p.organization_id LEFT JOIN establishments e ON e.id = p.establishment_id
        LEFT JOIN suppliers f ON f.id = p.supplier_id`,
      date: poDate,
      org: sql`p.organization_id`,
      dims: [
        ...common(poDate),
        { key: "fournisseur", label: "Fournisseur", expr: sql`coalesce(f.name, 'Sans fournisseur')` },
        { key: "statut", label: "Statut", expr: sql`p.status` },
      ],
      measures: [
        {
          key: "total",
          label: "Montant HT (€)",
          input: sql`p.total_ht`,
          agg: sql`round(coalesce(sum(x.mi), 0), 2)`,
          kind: "euros",
        },
        { key: "commandes", label: "Commandes", input: sql`1`, agg: sql`count(*)`, kind: "nombre" },
      ],
    },
    {
      key: "haccp",
      label: "Relevés HACCP",
      hint: "Relevés de température (hors annulés).",
      from: sql`temperature_readings r LEFT JOIN organizations o ON o.id = r.organization_id LEFT JOIN establishments e ON e.id = r.establishment_id
        LEFT JOIN equipment q ON q.id = r.equipment_id`,
      date: trDate,
      org: sql`r.organization_id`,
      dims: [
        ...common(trDate),
        { key: "equipement", label: "Équipement", expr: sql`coalesce(q.name, 'Sans équipement')` },
        { key: "conforme", label: "Conforme", expr: sql`CASE WHEN r.conform THEN 'Conforme' ELSE 'Non conforme' END` },
        {
          key: "saisie",
          label: "Saisie",
          expr: sql`CASE WHEN r.sensor_id IS NOT NULL THEN 'Sonde' ELSE 'À la main' END`,
        },
      ],
      measures: [
        { key: "releves", label: "Relevés", input: sql`1`, agg: sql`count(*)`, kind: "nombre" },
        {
          key: "non_conformes",
          label: "Non conformes",
          input: sql`r.conform`,
          agg: sql`count(*) FILTER (WHERE NOT x.mi)`,
          kind: "nombre",
        },
      ],
    },
    {
      key: "heures",
      label: "Heures planifiées",
      hint: "Shifts du planning, pause déduite (un shift qui passe minuit compte jusqu'au lendemain).",
      from: sql`shifts s LEFT JOIN organizations o ON o.id = s.organization_id LEFT JOIN establishments e ON e.id = s.establishment_id`,
      date: shDate,
      org: sql`s.organization_id`,
      dims: [...common(shDate), { key: "equipe", label: "Équipe", expr: sql`coalesce(s.team, 'Sans équipe')` }],
      measures: [
        {
          key: "heures",
          label: "Heures",
          input: sql`greatest(0, mod(extract(epoch FROM (s.end_time::time - s.start_time::time))::numeric + 86400, 86400) / 3600 - coalesce(s.break_minutes, 0)::numeric / 60)`,
          agg: sql`round(coalesce(sum(x.mi), 0), 2)`,
          kind: "heures",
        },
        { key: "shifts", label: "Shifts", input: sql`1`, agg: sql`count(*)`, kind: "nombre" },
      ],
    },
  ];
}

/** Filtres de chaque sujet (lignes annulées, brouillons). */
const WHERE: Record<string, SQL> = {
  activite: sql`true`,
  achats: sql`p.ordered_at IS NOT NULL AND p.cancelled_at IS NULL`,
  haccp: sql`r.cancelled_at IS NULL`,
  heures: sql`s.start_time ~ '^[0-9]{2}:[0-9]{2}$' AND s.end_time ~ '^[0-9]{2}:[0-9]{2}$'`,
};

export const CUBE_PERIODS = [1, 3, 6, 12, 24] as const;
export const CUBE_MAX_COLUMNS = 24;
export const CUBE_MAX_ROWS = 300;

/** Description des sujets pour l'écran (sans SQL). */
export function cubeCatalog() {
  return subjects(sql``).map((s) => ({
    key: s.key,
    label: s.label,
    hint: s.hint,
    dims: s.dims.map((d) => ({ key: d.key, label: d.label })),
    measures: s.measures.map((m) => ({ key: m.key, label: m.label, kind: m.kind })),
  }));
}

export type CubeQuery = {
  sujet?: string;
  lignes?: string;
  colonnes?: string;
  mesure?: string;
  mois?: number;
  org?: string;
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function formatMeasure(kind: Measure["kind"], v: string | null): string {
  if (v === null) return "";
  if (kind === "euros") return formatEUR(Money.of(v));
  if (kind === "heures") return `${formatQuantity(v)} h`;
  return v.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}

/** Calcule le cube : cellules, totaux de ligne, de colonne et général (tous par PostgreSQL). */
export async function runCube(userId: string, q: CubeQuery, dbx: DB = defaultDb, now: Date = new Date()) {
  await assertDbAdmin(userId, dbx);
  return readOnly(dbx, async (tx) => {
    // Domaine d'un type du journal : petite liste lue en base, traduite ici, puis passée en paramètres.
    const types = (await tx.execute(sql`SELECT DISTINCT entity_type AS t FROM audit_log`)).rows as { t: string }[];
    const entityDomain = types.length
      ? sql`CASE l.entity_type ${sql.join(
          types.map((t) => sql`WHEN ${t.t} THEN ${domainOfEntity(t.t)}`),
          sql` `,
        )} ELSE 'Autres' END`
      : sql`'Autres'`;
    const all = subjects(entityDomain);
    const s = all.find((x) => x.key === q.sujet) ?? all[0]!;
    const rowDim =
      s.dims.find((d) => d.key === q.lignes) ??
      s.dims.find(
        (d) => d.key === (s.key === "achats" ? "fournisseur" : s.key === "activite" ? "domaine" : "etablissement"),
      )!;
    const colDim =
      s.dims.find((d) => d.key === q.colonnes && d.key !== rowDim.key) ??
      s.dims.find((d) => d.key === "mois" && d.key !== rowDim.key) ??
      s.dims.find((d) => d.key !== rowDim.key)!;
    const measure = s.measures.find((m) => m.key === q.mesure) ?? s.measures[0]!;
    const months = (CUBE_PERIODS as readonly number[]).includes(Number(q.mois)) ? Number(q.mois) : 6;
    const since = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months + 1, 1));
    const conds: SQL[] = [
      WHERE[s.key]!,
      sql`${s.date} >= ${since.toISOString()}::timestamptz`,
      sql`${s.date} <= ${now.toISOString()}::timestamptz`,
      sql`(o.id IS NULL OR o.is_demo = false)`,
    ];
    if (q.org && UUID.test(q.org)) conds.push(sql`${s.org} = ${q.org}::uuid`);
    // Sous-requête : les dimensions deviennent des colonnes nommées (a, b), regroupées ensuite par GROUPING SETS.
    const res = (
      await tx.execute(sql`
      SELECT x.a, x.b, (${measure.agg})::text AS v, GROUPING(x.a) AS ga, GROUPING(x.b) AS gb
      FROM (SELECT ${rowDim.expr} AS a, ${colDim.expr} AS b, ${measure.input} AS mi FROM ${s.from} WHERE ${sql.join(conds, sql` AND `)}) x
      GROUP BY GROUPING SETS ((x.a, x.b), (x.a), (x.b), ())`)
    ).rows as { a: string | null; b: string | null; v: string; ga: number; gb: number }[];
    const cells = new Map<string, string>();
    const rowTotal = new Map<string, string>();
    const colTotal = new Map<string, string>();
    let total: string | null = null;
    for (const r of res) {
      const a = r.a ?? "—";
      const b = r.b ?? "—";
      if (Number(r.ga) === 0 && Number(r.gb) === 0) cells.set(`${a}\u0000${b}`, r.v);
      else if (Number(r.ga) === 0) rowTotal.set(a, r.v);
      else if (Number(r.gb) === 0) colTotal.set(b, r.v);
      else total = r.v;
    }
    // Tri : les mois et jours dans l'ordre, le reste par total décroissant (comparaison de valeurs décimales exactes).
    const ordered = (m: Map<string, string>, dim: Dim) =>
      [...m.keys()].sort((x, y) =>
        dim.key === "mois" || dim.key === "jour"
          ? x.localeCompare(y)
          : Money.of(m.get(y)!).amount.comparedTo(Money.of(m.get(x)!).amount) || x.localeCompare(y),
      );
    const rows = ordered(rowTotal, rowDim);
    const cols = ordered(colTotal, colDim);
    return {
      subject: { key: s.key, label: s.label, hint: s.hint },
      rowDim: { key: rowDim.key, label: rowDim.label },
      colDim: { key: colDim.key, label: colDim.label },
      measure: { key: measure.key, label: measure.label, kind: measure.kind },
      months,
      since,
      rows: rows.map((k) => ({ key: k, label: rowDim.display?.(k) ?? k, total: rowTotal.get(k)! })),
      cols: cols.map((k) => ({ key: k, label: colDim.display?.(k) ?? k, total: colTotal.get(k)! })),
      cell: (a: string, b: string) => cells.get(`${a}\u0000${b}`) ?? null,
      total,
    };
  });
}

/** Export Excel du cube complet (toutes les lignes et colonnes), journalisé. */
export async function exportCube(userId: string, q: CubeQuery, dbx: DB = defaultDb, now: Date = new Date()) {
  const c = await runCube(userId, q, dbx, now);
  // Valeurs décimales exactes venues de PostgreSQL, écrites « 1234,56 » : xlsxDoc les enregistre comme nombres sans arrondi.
  const unit = (v: string | null) => (v === null ? null : v.replace(".", ","));
  const head = [`${c.rowDim.label} \\ ${c.colDim.label}`, ...c.cols.map((x) => x.label), "Total"];
  const body = c.rows.map((r) => [r.label, ...c.cols.map((x) => unit(c.cell(r.key, x.key))), unit(r.total)]);
  body.push(["Total", ...c.cols.map((x) => unit(x.total)), unit(c.total)]);
  const file = xlsxDoc(c.subject.label, head, body, { moneyColumns: c.measure.kind === "euros" ? head.slice(1) : [] });
  await writeAudit(dbx, {
    organizationId: null,
    userId,
    action: "platform.db_cube_export",
    entityType: "db_cube",
    entityId: c.subject.key,
    after: {
      lignes: c.rowDim.key,
      colonnes: c.colDim.key,
      mesure: c.measure.key,
      mois: c.months,
      lignesExportees: c.rows.length,
    },
  });
  return { file, name: `altair-cube-${c.subject.key}-${now.toISOString().slice(0, 10)}.xlsx` };
}
