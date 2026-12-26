/**
 * Cube de données (lot 5 du chantier Base de données, v0.493, ADR-306) : Admin ALTAIR › Base de données › Cube.
 *
 * Croise deux dimensions au choix sur l'activité du journal (nombre d'écritures, de personnes), toutes organisations, en lecture seule (même transaction READ ONLY que `db-explorer`). Les dimensions et mesures sont
 * une liste fermée d'expressions SQL écrites ici : rien de ce que tape la personne n'entre dans la requête, sauf les
 * valeurs des filtres, passées en paramètres. Tous les totaux (lignes, colonnes, général) sont calculés par PostgreSQL
 * (GROUPING SETS). Aucune donnée personnelle : clients = organisations, jamais de nom de salarié ou de client du restaurant.
 *
 * v0.525 (audit admin AD-08) : les sujets « Achats commandés », « Relevés HACCP » et « Heures planifiées » sont retirés.
 * Le fondateur ne suit pas les restaurants au quotidien : le cube ne montre plus que l'activité (volumes d'usage).
 */
import { todayParis } from "@/lib/web/scope";
import { parisInstant } from "@/lib/reservations/rules";
import { sql, type SQL } from "drizzle-orm";
import { db as defaultDb, type DB } from "@/lib/db/pool";
import { ROLE_LABEL, type Role } from "@/lib/auth/permissions";
import { domainLabel, domainOf } from "@/lib/platform/db-catalog";
import { Money, formatEUR, formatQuantity } from "@/lib/finance";
import { xlsxDoc } from "@/lib/reports/xlsx";
import { writeAudit } from "@/lib/services/core/audit";
import { personOf, tabletPeopleJoin } from "@/lib/services/account/tablet-people";
import { assertDbAdmin, readOnly } from "@/lib/services/platform/db-explorer";
import { auditChannel } from "@/lib/services/platform/data-room";

/** Colonnes du journal lues par une dimension ou une mesure, en plus de l'organisation et de la date. */
type Column = "establishment_id" | "entity_type" | "action" | "source" | "user_id";
type Dim = { key: string; label: string; expr: SQL; cols?: Column[]; display?: (v: string) => string };
/** `input` : valeur lue sur chaque ligne ; `agg` : agrégat appliqué à la colonne `mi` de la sous-requête. */
type Measure = {
  key: string;
  label: string;
  input: SQL;
  cols?: Column[];
  agg: SQL;
  kind: "nombre" | "euros" | "heures";
};
type Subject = {
  key: string;
  label: string;
  hint: string;
  from: SQL;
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
export const CUBE_CHANNEL: Record<string, string> = {
  web: "Site",
  systeme: "Automatique",
  planificateur: "Automatique",
  assistance: "Assistance ALTAIR",
  tablette: "Tablette",
  api: "API",
  import: "Import",
};
const VERB: Record<string, string> = {
  create: "Création",
  update: "Modification",
  delete: "Suppression",
  cancel: "Annulation",
  archive: "Archivage",
  login: "Connexion",
};

/** Nom et identifiant : deux clients ou deux restaurants du même nom ne s'additionnent plus en une seule ligne (C14-092). */
const SEP = "\u001f";
const named = (v: string) => v.split(SEP)[0]!;
const common = (date: SQL): Dim[] => [
  {
    key: "client",
    label: "Client",
    expr: sql`coalesce(o.name || ${SEP}::text || o.id::text, 'Plateforme')`,
    display: named,
  },
  { key: "mois", label: "Mois", expr: sql`to_char(${date} AT TIME ZONE ${PARIS}, 'YYYY-MM')`, display: month },
  { key: "jour", label: "Jour de la semaine", expr: sql`to_char(${date} AT TIME ZONE ${PARIS}, 'ID')`, display: day },
  {
    key: "etablissement",
    label: "Restaurant",
    expr: sql`coalesce(e.name || ${SEP}::text || e.id::text, 'Sans restaurant')`,
    cols: ["establishment_id"],
    display: named,
  },
];

/** Domaine d'un type du journal (« employee » → RH et planning), calculé à partir du catalogue des tables. */
export function domainOfEntity(entityType: string): string {
  const e = entityType.toLowerCase();
  // Le pluriel d'abord : c'est le nom de la table (« sales_guide » est rangé avec les fiches de poste, pas avec les ventes).
  for (const t of [`${e}s`, e.replace(/y$/, "ies"), `${e}es`, e]) {
    const d = domainOf(t);
    if (d) return domainLabel(d);
  }
  if (/^(auth|platform|account|session|user|privacy|retention|db_)/.test(e)) return domainLabel("securite");
  const NAMED: Record<string, Parameters<typeof domainLabel>[0]> = {
    accident_stop: "rh",
    campaign: "clients",
    contract_trame: "rh",
    document: "outils",
    expense: "finance",
    fee_rule: "structure",
    feedback: "outils",
    integration: "outils",
    pdf_studio: "outils",
    report: "finance",
  };
  if (NAMED[e]) return domainLabel(NAMED[e]);
  return "Autres";
}

function subjects(entityDomain: SQL): Subject[] {
  const auditDate = sql`l.created_at`;
  return [
    {
      key: "activite",
      label: "Activité (journal)",
      hint: "Chaque écriture inscrite au journal « qui a fait quoi ».",
      from: sql`l LEFT JOIN organizations o ON o.id = l.organization_id LEFT JOIN establishments e ON e.id = l.establishment_id
        LEFT JOIN memberships m ON m.user_id = l.user_id AND m.organization_id = l.organization_id ${tabletPeopleJoin("l")}`,
      dims: [
        ...common(auditDate),
        { key: "domaine", label: "Domaine", expr: entityDomain, cols: ["entity_type"] },
        {
          key: "action",
          label: "Action",
          expr: sql`split_part(l.action, '.', array_length(string_to_array(l.action, '.'), 1))`,
          cols: ["action"],
          display: (v) => VERB[v] ?? v,
        },
        { key: "type", label: "Type de fiche", expr: sql`l.entity_type`, cols: ["entity_type"] },
        {
          key: "canal",
          label: "Canal",
          expr: sql`coalesce(${auditChannel("l")}, 'non précisé')`,
          cols: ["source"],
          display: (v) => CUBE_CHANNEL[v] ?? v,
        },
        {
          key: "role",
          label: "Rôle",
          expr: sql`coalesce(m.role::text, CASE WHEN tp.id IS NULL THEN 'aucun' ELSE 'tablette' END)`,
          cols: ["user_id"],
          display: (v) =>
            ROLE_LABEL[v as Role] ??
            (v === "aucun" ? "Système ou plateforme" : v === "tablette" ? "Tablette partagée" : v),
        },
      ],
      measures: [
        { key: "evenements", label: "Écritures", input: sql`1`, agg: sql`coalesce(sum(x.n), 0)`, kind: "nombre" },
        {
          key: "personnes",
          label: "Personnes",
          input: personOf("l"),
          cols: ["user_id"],
          agg: sql`count(DISTINCT x.mi)`,
          kind: "nombre",
        },
      ],
    },
  ];
}

/** Filtres de chaque sujet (lignes annulées, brouillons). */
const WHERE: Record<string, SQL> = {
  activite: sql`true`,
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

const chooseRow = (s: Subject, q: CubeQuery): Dim =>
  s.dims.find((d) => d.key === q.lignes) ??
  s.dims.find((d) => d.key === (s.key === "activite" ? "domaine" : "etablissement"))!;
function chooseColumn(s: Subject, q: CubeQuery): Dim {
  const row = chooseRow(s, q);
  return (
    s.dims.find((d) => d.key === q.colonnes && d.key !== row.key) ??
    s.dims.find((d) => d.key === "mois" && d.key !== row.key) ??
    s.dims.find((d) => d.key !== row.key)!
  );
}

/**
 * Types de fiche présents au journal : l'index est lu de saut en saut, entreprise par entreprise. Relire les millions de lignes
 * pour une quarantaine de mots dépassait les 5 secondes accordées, et la page ne s'ouvrait plus (C12-110).
 */
const TYPES_DU_JOURNAL = sql`
  WITH RECURSIVE s AS (
    (SELECT organization_id AS o, entity_type AS t FROM audit_log WHERE organization_id IS NOT NULL ORDER BY 1, 2 LIMIT 1)
    UNION ALL
    SELECT n.o, n.t FROM s, LATERAL (
      SELECT organization_id AS o, entity_type AS t FROM audit_log
      WHERE (organization_id, entity_type) > (s.o, s.t) ORDER BY 1, 2 LIMIT 1) n
  ), p AS (
    (SELECT entity_type AS t FROM audit_log WHERE organization_id IS NULL ORDER BY 1 LIMIT 1)
    UNION ALL
    SELECT n.t FROM p, LATERAL (
      SELECT entity_type AS t FROM audit_log WHERE organization_id IS NULL AND entity_type > p.t ORDER BY 1 LIMIT 1) n
  )
  SELECT t FROM s UNION SELECT t FROM p`;

/** Débuts des mois ou des jours de Paris, du premier jour à aujourd'hui. */
export function periodStarts(firstDay: string, today: string, step: "mois" | "jour"): string[] {
  const out: string[] = [];
  const [y, m, d] = firstDay.split("-").map(Number) as [number, number, number];
  for (let i = 0; ; i++) {
    const at = new Date(step === "mois" ? Date.UTC(y, m - 1 + i, 1) : Date.UTC(y, m - 1, d + i))
      .toISOString()
      .slice(0, 10);
    if (at > today) return out;
    out.push(parisInstant(at, "00:00").toISOString());
  }
}

/** Calcule le cube : cellules, totaux de ligne, de colonne et général (tous par PostgreSQL). */
export async function runCube(userId: string, q: CubeQuery, dbx: DB = defaultDb, now: Date = new Date()) {
  await assertDbAdmin(userId, dbx);
  return readOnly(dbx, async (tx) => {
    // Domaine d'un type du journal : petite liste lue en base, traduite ici, puis passée en paramètres. Seulement
    // quand le domaine est affiché (C12-043).
    const ask = subjects(sql``).find((x) => x.key === q.sujet) ?? subjects(sql``)[0]!;
    const asked = [chooseRow(ask, q), chooseColumn(ask, q)];
    const types = asked.some((d) => d.key === "domaine")
      ? ((await tx.execute(TYPES_DU_JOURNAL)).rows as { t: string }[])
      : [];
    const entityDomain = types.length
      ? sql`CASE l.entity_type ${sql.join(
          types.map((t) => sql`WHEN ${t.t} THEN ${domainOfEntity(t.t)}`),
          sql` `,
        )} ELSE 'Autres' END`
      : sql`'Autres'`;
    const all = subjects(entityDomain);
    const s = all.find((x) => x.key === q.sujet) ?? all[0]!;
    const rowDim = chooseRow(s, q);
    const colDim = chooseColumn(s, q);
    const measure = s.measures.find((m) => m.key === q.mesure) ?? s.measures[0]!;
    const months = (CUBE_PERIODS as readonly number[]).includes(Number(q.mois)) ? Number(q.mois) : 6;
    // Du 1er du mois, minuit à Paris : à l'heure universelle, les premières heures du mois manquaient.
    const [year, monthNo] = todayParis(now).split("-").map(Number) as [number, number];
    const firstDay = new Date(Date.UTC(year, monthNo - months, 1)).toISOString().slice(0, 10);
    const since = parisInstant(firstDay, "00:00");
    const conds: SQL[] = [WHERE[s.key]!, sql`(o.id IS NULL OR o.is_demo = false)`];
    // Le journal est d'abord réduit à ses colonnes utiles, avec le nombre de lignes semblables, et la date ramenée au début de
    // son mois ou de son jour de Paris. Les noms, rôles et domaines ne sont cherchés qu'ensuite, sur quelques milliers de
    // lignes : avec quatre millions de lignes la page dépassait les 5 secondes accordées et ne s'ouvrait plus (C12-012).
    const dims = [rowDim, colDim];
    const starts = periodStarts(firstDay, todayParis(now), dims.some((d) => d.key === "jour") ? "jour" : "mois");
    const read = new Set<Column>([...dims.flatMap((d) => d.cols ?? []), ...(measure.cols ?? [])]);
    const column = (c: Column) =>
      read.has(c) ? sql`g.${sql.raw(c)}` : sql.raw(`NULL::${c.endsWith("_id") ? "uuid" : "text"} AS ${c}`);
    const raw = sql.join(
      [sql`organization_id`, ...[...read].map((c) => sql.raw(c)), sql`width_bucket(created_at, b.starts)`],
      sql`, `,
    );
    const oneOrg = q.org && UUID.test(q.org) ? sql`AND organization_id = ${q.org}::uuid` : sql``;
    // Sous-requête : les dimensions deviennent des colonnes nommées (a, b), regroupées ensuite par GROUPING SETS. Les lignes
    // semblables y sont d'abord réunies (n = leur nombre) : trier des millions de lignes dépassait les 5 secondes (C12-043).
    await tx.execute(sql`SET LOCAL work_mem = '64MB'`);
    const res = (
      await tx.execute(sql`
      WITH b AS (SELECT ${sql.param(starts)}::timestamptz[] AS starts),
      l AS (SELECT g.organization_id, ${sql.join((["establishment_id", "entity_type", "action", "source", "user_id"] as const).map(column), sql`, `)}, b.starts[g.k] AS created_at, g.c
        FROM (SELECT ${raw} AS k, count(*) AS c FROM audit_log, b
          WHERE created_at >= ${since.toISOString()}::timestamptz AND created_at <= ${now.toISOString()}::timestamptz ${oneOrg}
          GROUP BY ${sql.raw(Array.from({ length: read.size + 2 }, (_, i) => i + 1).join(", "))}) g, b)
      SELECT x.a, x.b, (${measure.agg})::text AS v, GROUPING(x.a) AS ga, GROUPING(x.b) AS gb
      FROM (SELECT ${rowDim.expr} AS a, ${colDim.expr} AS b, ${measure.input} AS mi, sum(l.c) AS n FROM ${s.from} WHERE ${sql.join(conds, sql` AND `)} GROUP BY 1, 2, 3) x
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
    // Même nom deux fois : le début de l'identifiant les distingue à l'écran et dans le fichier.
    const labels = (keys: string[], dim: Dim) => {
      const shown = keys.map((k) => dim.display?.(k) ?? k);
      return keys.map((k, i) => {
        const id = k.split(SEP)[1];
        return id && shown.filter((x) => x === shown[i]).length > 1 ? `${shown[i]} (${id.slice(0, 8)})` : shown[i]!;
      });
    };
    const rowLabels = labels(rows, rowDim);
    const colLabels = labels(cols, colDim);
    return {
      subject: { key: s.key, label: s.label, hint: s.hint },
      rowDim: { key: rowDim.key, label: rowDim.label },
      colDim: { key: colDim.key, label: colDim.label },
      measure: { key: measure.key, label: measure.label, kind: measure.kind },
      months,
      since,
      rows: rows.map((k, i) => ({ key: k, label: rowLabels[i]!, total: rowTotal.get(k)! })),
      cols: cols.map((k, i) => ({ key: k, label: colLabels[i]!, total: colTotal.get(k)! })),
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
  const file = await xlsxDoc(c.subject.label, head, body, {
    moneyColumns: c.measure.kind === "euros" ? head.slice(1) : [],
  });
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
  return { file, name: `altair-cube-${c.subject.key}-${todayParis(now)}.xlsx` };
}
