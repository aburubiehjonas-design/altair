/**
 * Rapports (lot 8, étape 3) : rapport de gestion d'une période (PDF), exports CSV pour Excel ou le comptable,
 * et envoi automatique par e-mail chaque lundi (semaine écoulée), le 1er du mois (mois écoulé) ou les jours choisis (veille),
 * à l'heure choisie, PDF joint et notification dans ALTAIR (v0.88).
 * Depuis v0.89, un envoi programmé peut aussi être un rapport de fermeture (`kind = fermeture`, la veille, un établissement : `closing-report.ts`).
 * Le rapport réutilise les moteurs existants (résultat estimé, trésorerie, devis, documents) : aucun chiffre recalculé à part.
 * Chaque section n'apparaît que si le rôle peut consulter les données correspondantes.
 */
import { and, asc, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, PermissionDeniedError, type AccessContext } from "@/lib/auth/permissions";
import { D, Money, formatEUR, DATA_STATUS_LABEL, type Figure, type Period } from "@/lib/finance";
import { renderPdf, type Block } from "@/lib/documents/pdf";
import { bankCategoryLabel } from "@/lib/bank/rules";
import { docCategoryLabel, dueLabel } from "@/lib/business-docs/rules";
import { quoteStatusLabel } from "@/lib/quotes/rules";
import { xlsxDoc } from "@/lib/reports/xlsx";
import { SALES_CHANNEL_LABEL, type SalesChannel } from "@/lib/imports/sales-csv-v2";
import {
  addDaysIso,
  csvAmount,
  csvDoc,
  dailyOccurrence,
  lastMonth,
  lastWeek,
  periodLabel,
  previousPeriod,
  sameLastYear,
} from "@/lib/reports/period";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { closingMail, closingReport, closingReportPdf } from "@/lib/services/finance/closing-report";
import { activeAccount, treasury } from "@/lib/services/finance/bank";
import { dueDocuments } from "@/lib/services/finance/business-docs";
import { activeMailConfig, deliverOutbox, enqueueMail } from "@/lib/services/core/mail";
import { listEstablishments } from "@/lib/services/account/structure";
import { groupSummary } from "@/lib/services/steering/group-dashboard";
import { resolveEstablishmentScope } from "@/lib/services/core/scope";
import { dispatchNotification } from "@/lib/services/core/notification-center";
import { writeAudit } from "@/lib/services/core/audit";
import { loadAccessContext } from "@/lib/services/core/access";
import { todayParis } from "@/lib/web/scope";
import { fmtMinutes } from "@/lib/team/clock";

import { ReportError } from "@/lib/reports/errors";
import {
  conditionMet,
  customizeSections,
  isReportAudience,
  isReportIndicator,
  REPORT_INDICATORS,
  type SendCondition,
} from "@/lib/reports/custom";
export { ReportError };

export interface ReportLine {
  /** Indicateur (rapports personnalisés, v0.167). */ key?: string;
  label: string;
  value: string;
  /** Valeur brute décimale (condition d'envoi). */ raw?: string | null;
  previous?: string | null;
  lastYear?: string | null;
  note?: string | null;
}
export interface ReportSection {
  key?: string;
  title: string;
  lines: ReportLine[];
  table?: { columns: string[]; rows: string[][] };
}

const eur = (v: string | null) => (v === null ? "Donnée manquante" : formatEUR(Money.of(v)));
const show = (f: Figure) =>
  f.value === null
    ? "Donnée manquante"
    : f.unit === "EUR" || f.unit === "EUR_per_cover"
      ? formatEUR(Money.of(f.value))
      : f.unit === "percent"
        ? `${f.value.replace(".", ",")} %`
        : f.unit === "minutes"
          ? fmtMinutes(Number(f.value))
          : f.value;
const statusNote = (f: Figure) => (f.value === null ? (f.warnings[0] ?? null) : DATA_STATUS_LABEL[f.status]);
const frDate = (iso: string | null) => (iso ? iso.split("-").reverse().join("/") : "");

/** Rapport de gestion : sections selon les droits du rôle. */
export async function managementReport(
  ctx: AccessContext,
  selection: string | "all",
  period: Period,
  today: string,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "dashboard.view");
  const ids = await resolveEstablishmentScope(ctx, selection, dbx);
  if (!ids.length) throw new ReportError("Aucun établissement accessible.");
  const names = (await listEstablishments(ctx, dbx)).filter((r) => ids.includes(r.e.id)).map((r) => r.e.name);
  const can = (p: Parameters<typeof hasPermission>[1]) => hasPermission(ctx, p);
  const sections: ReportSection[] = [];

  if (can("finance.view") && can("sales.view")) {
    const [r, prev, ly] = await Promise.all([
      getOperatingResult(ctx, ids, period, dbx),
      getOperatingResult(ctx, ids, previousPeriod(period), dbx),
      getOperatingResult(ctx, ids, sameLastYear(period), dbx),
    ]);
    type K =
      | "revenueHt"
      | "revenueTtc"
      | "covers"
      | "averageTicketTtc"
      | "chargesHt"
      | "operatingResult"
      | "operatingMargin"
      | "foodCostRatio"
      | "laborCostRatio"
      | "primeCostRatio";
    const line = (k: K): ReportLine => ({
      key: k,
      raw: r[k].value,
      label: r[k].label,
      value: show(r[k]),
      previous: prev[k].value === null ? null : show(prev[k]),
      lastYear: ly[k].value === null ? null : show(ly[k]),
      note: statusNote(r[k]),
    });
    sections.push({
      key: "resultat",
      title: "Ventes et résultat estimé",
      lines: (
        [
          "revenueHt",
          "revenueTtc",
          "covers",
          "averageTicketTtc",
          "chargesHt",
          "operatingResult",
          "operatingMargin",
          "foodCostRatio",
          "laborCostRatio",
          "primeCostRatio",
        ] as const
      ).map(line),
      table: r.chargesByCategory.length
        ? {
            columns: ["Charges par catégorie", "Montant HT"],
            rows: r.chargesByCategory.map((c) => [c.label, eur(c.amountHt)]),
          }
        : undefined,
    });
  }

  if (can("bank.view") && ids.length === 1) {
    const t = await treasury(ctx, ids[0]!, today, 30, {}, dbx);
    if (t.hasData) {
      sections.push({
        key: "tresorerie",
        title: "Trésorerie (aujourd'hui et 30 prochains jours)",
        lines: [
          { label: t.figures.balance.label, value: show(t.figures.balance), note: statusNote(t.figures.balance) },
          {
            label: t.figures.low.label,
            value: show(t.figures.low),
            note: `${DATA_STATUS_LABEL.forecast} · ${frDate(t.low.date)}`,
          },
          { label: t.figures.end.label, value: show(t.figures.end), note: DATA_STATUS_LABEL.forecast },
          { label: t.figures.payables.label, value: show(t.figures.payables), note: null },
        ],
      });
      const tx = schema.bankTransactions;
      const cats = await dbx
        .select({ category: tx.category, total: sql<string>`sum(${tx.amount})`, n: sql<number>`count(*)::int` })
        .from(tx)
        .where(
          and(
            eq(tx.organizationId, ctx.organizationId),
            eq(tx.establishmentId, ids[0]!),
            gte(tx.bookingDate, period.from),
            lte(tx.bookingDate, period.to),
            activeAccount(tx.accountId),
          ),
        )
        .groupBy(tx.category);
      if (cats.length)
        sections[sections.length - 1]!.table = {
          columns: ["Mouvements bancaires de la période", "Montant"],
          rows: cats
            .sort((a, b) => Money.of(a.total).compare(Money.of(b.total)))
            .map((c) => [`${bankCategoryLabel(c.category)} (${c.n})`, eur(c.total)]),
        };
    }
  }

  if (can("quotes.view")) {
    const q = schema.quotes;
    const rows = await dbx
      .select({ status: q.status, ttc: q.totalTtc, acceptedAt: q.acceptedAt, sentAt: q.sentAt })
      .from(q)
      .where(and(eq(q.organizationId, ctx.organizationId), inArray(q.establishmentId, ids)));
    // Les périodes sont des dates calendaires de Paris : un devis envoyé le 1er à 00 h 30 (heure de Paris) appartient au 1er.
    const inP = (d: Date | null) => {
      if (!d) return false;
      const day = todayParis(d);
      return day >= period.from && day <= period.to;
    };
    const sent = rows.filter((r) => inP(r.sentAt)),
      accepted = rows.filter((r) => r.status === "accepte" && inP(r.acceptedAt));
    if (sent.length || accepted.length)
      sections.push({
        key: "devis",
        title: "Devis",
        lines: [
          {
            label: "Devis envoyés",
            value: `${sent.length} · ${eur(Money.sum(sent.map((r) => Money.of(r.ttc))).toFixed())} TTC`,
          },
          {
            label: "Devis acceptés",
            value: `${accepted.length} · ${eur(Money.sum(accepted.map((r) => Money.of(r.ttc))).toFixed())} TTC`,
          },
        ],
      });
  }

  if (can("documents.view")) {
    const due = (await dueDocuments(ctx, ids, today, dbx)).filter(
      (d) => d.due.state === "expired" || d.due.state === "soon",
    );
    if (due.length)
      sections.push({
        key: "echeances",
        title: "Échéances à surveiller",
        lines: [],
        table: {
          columns: ["Document", "Échéance"],
          rows: due.map((d) => [
            `${d.title} (${docCategoryLabel(d.category)})`,
            `${frDate(d.expiresOn)} · ${dueLabel(d.due.state, d.due.days)}`,
          ]),
        },
      });
  }

  if (!sections.length) throw new ReportError("Votre rôle ne donne accès à aucune donnée de rapport.");
  return {
    period,
    previous: previousPeriod(period),
    lastYear: sameLastYear(period),
    label: periodLabel(period),
    establishments: names,
    sections,
    generatedAt: new Date(),
  };
}

export type ManagementReport = Awaited<ReturnType<typeof managementReport>>;

/**
 * Rapport personnalisé (REPORT-CUSTOM-001 et 002) : indicateurs choisis, dans l'ordre choisi, filtrés selon le public.
 * Le rapport complet reste établi avec les droits de la personne (aucune section qu'elle ne pourrait pas voir).
 */
export function customizeReport(
  r: ManagementReport,
  indicators: readonly string[] | null,
  audience: string | null,
): ManagementReport {
  const sections = customizeSections(r.sections, indicators, audience);
  if (!sections.length)
    throw new ReportError("Aucun des indicateurs choisis n'est disponible pour cette période ou ce public.");
  return { ...r, sections };
}

export async function reportPdf(r: ManagementReport, organization: string, title = "Rapport de gestion") {
  const b: Block[] = [
    { kind: "title", text: title },
    { kind: "para", text: `${r.label} · ${r.establishments.join(", ")}`, align: "center" },
    {
      kind: "para",
      text: `Établi le ${r.generatedAt.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "long", timeStyle: "short" })} par ALTAIR. Chiffres estimés à partir des données saisies et importées : ils ne remplacent pas la comptabilité officielle (Pennylane).`,
      size: 8,
      align: "center",
    },
  ];
  for (const s of r.sections) {
    b.push({ kind: "space", size: 6 }, { kind: "heading", text: s.title });
    if (s.lines.length) {
      const hasPrev = s.lines.some((l) => l.previous !== undefined);
      b.push({
        kind: "table",
        size: 9,
        columns: hasPrev
          ? [
              { label: "Indicateur", width: 28 },
              { label: "Période", width: 17, align: "right" },
              { label: "Période précédente", width: 17, align: "right" },
              { label: "Un an avant (N-1)", width: 17, align: "right" },
              { label: "Statut", width: 21 },
            ]
          : [
              { label: "Indicateur", width: 40 },
              { label: "Valeur", width: 25, align: "right" },
              { label: "Statut", width: 35 },
            ],
        rows: s.lines.map((l) =>
          hasPrev
            ? [l.label, l.value, l.previous ?? "—", l.lastYear ?? "—", l.note ?? ""]
            : [l.label, l.value, l.note ?? ""],
        ),
      });
    }
    if (s.table)
      b.push(
        { kind: "space", size: 4 },
        {
          kind: "table",
          size: 9,
          columns: s.table.columns.map((c, i) => ({
            label: c,
            width: i === 0 ? 65 : 35,
            align: i === 0 ? ("left" as const) : ("right" as const),
          })),
          rows: s.table.rows,
        },
      );
  }
  return renderPdf(b, {
    title: `${title} ${r.label}`,
    author: organization,
    footer: `${organization} · rapport ${r.label}`,
  });
}

/* ───────── Exports CSV ───────── */

export const EXPORTS = [
  { code: "ventes", label: "Ventes (lignes)", permission: "sales.view" },
  { code: "ventes_paiements", label: "Paiements de tickets (format v2)", permission: "sales.view" },
  { code: "achats", label: "Factures d'achat", permission: "purchases.view" },
  { code: "banque", label: "Opérations bancaires", permission: "bank.view" },
  { code: "devis", label: "Devis", permission: "quotes.view" },
] as const;

export async function exportCsv(
  ctx: AccessContext,
  code: string,
  selection: string | "all",
  period: Period,
  dbx: DB = defaultDb,
): Promise<{ fileName: string; body: string }> {
  const t = await exportTable(ctx, code, selection, period, dbx);
  return { fileName: `${t.base}.csv`, body: csvDoc(t.head, t.rows) };
}

/** Colonnes affichées en euros dans le fichier Excel. */
const MONEY_COLUMNS = ["HT", "TVA", "TTC", "Montant", "Acompte", "Remise TTC", "Offert TTC"] as const;

/** Même export au format Excel (.xlsx) : montants en euros, dates en vraies dates, en-tête figé avec filtres. */
export async function exportXlsx(
  ctx: AccessContext,
  code: string,
  selection: string | "all",
  period: Period,
  dbx: DB = defaultDb,
): Promise<{ fileName: string; body: Uint8Array }> {
  const t = await exportTable(ctx, code, selection, period, dbx);
  return { fileName: `${t.base}.xlsx`, body: xlsxDoc(t.label, t.head, t.rows, { moneyColumns: MONEY_COLUMNS }) };
}

async function exportTable(ctx: AccessContext, code: string, selection: string | "all", period: Period, dbx: DB) {
  const def = EXPORTS.find((e) => e.code === code);
  if (!def) throw new ReportError("Export inconnu.");
  assertPermission(ctx, def.permission);
  const ids = await resolveEstablishmentScope(ctx, selection, dbx);
  if (!ids.length) throw new PermissionDeniedError("establishment");
  const est = new Map((await listEstablishments(ctx, dbx)).map((r) => [r.e.id, r.e.name]));
  const base = `altair-${code}-${period.from}-${period.to}`;
  let head: string[];
  let rows: (string | number | null)[][];
  if (code === "ventes") {
    const canTeam = hasPermission(ctx, "team.view");
    const s = schema.salesEntries;
    const data = await dbx
      .select()
      .from(s)
      .where(
        and(
          eq(s.organizationId, ctx.organizationId),
          inArray(s.establishmentId, ids),
          gte(s.businessDate, period.from),
          lte(s.businessDate, period.to),
        ),
      )
      .orderBy(asc(s.businessDate), asc(s.ticketRef));
    // Colonnes du format v2 ajoutées EN FIN de ligne : l'ordre des colonnes historiques ne change pas.
    head = [
      "Date",
      "Établissement",
      "Ticket",
      "Catégorie",
      "HT",
      "Taux TVA",
      "TVA",
      "TTC",
      "Couverts",
      "Paiement",
      "Statut",
      "Format",
      "Ligne",
      "Heure",
      "Service",
      "Produit",
      "Quantité",
      "Serveur",
      "Table",
      "Canal",
      "Remise TTC",
      "Offert TTC",
    ];
    rows = data.map((r) => [
      frDate(r.businessDate),
      est.get(r.establishmentId) ?? "",
      r.ticketRef,
      r.category,
      csvAmount(r.amountHt),
      `${Money.of(r.vatRate).mul(100).toFixed().replace(".", ",")} %`,
      csvAmount(r.vatAmount),
      csvAmount(r.amountTtc),
      r.covers,
      r.paymentMethod,
      DATA_STATUS_LABEL[r.dataStatus],
      `v${r.formatVersion}`,
      r.lineRef,
      r.soldTime ? r.soldTime.slice(0, 5) : null,
      r.service,
      r.product,
      r.quantity === null ? null : new D(r.quantity).toFixed().replace(".", ","),
      canTeam ? r.serverName : r.serverName ? "Non communiqué" : null,
      r.tableLabel,
      r.channel ? (SALES_CHANNEL_LABEL[r.channel as SalesChannel] ?? r.channel) : null,
      r.discountTtc === null ? null : csvAmount(r.discountTtc),
      r.compTtc === null ? null : csvAmount(r.compTtc),
    ]);
  } else if (code === "ventes_paiements") {
    const p = schema.salesPayments;
    const data = await dbx
      .select()
      .from(p)
      .where(
        and(
          eq(p.organizationId, ctx.organizationId),
          inArray(p.establishmentId, ids),
          gte(p.businessDate, period.from),
          lte(p.businessDate, period.to),
        ),
      )
      .orderBy(asc(p.businessDate), asc(p.ticketRef));
    head = ["Date", "Établissement", "Ticket", "Mode de paiement", "Montant", "Statut"];
    rows = data.map((r) => [
      frDate(r.businessDate),
      est.get(r.establishmentId) ?? "",
      r.ticketRef,
      r.method,
      csvAmount(r.amountTtc),
      DATA_STATUS_LABEL[r.dataStatus],
    ]);
  } else if (code === "achats") {
    const p = schema.purchaseInvoices;
    const data = await dbx
      .select({ p, supplier: schema.suppliers.name })
      .from(p)
      .innerJoin(schema.suppliers, eq(schema.suppliers.id, p.supplierId))
      .where(
        and(
          eq(p.organizationId, ctx.organizationId),
          inArray(p.establishmentId, ids),
          isNull(p.cancelledAt),
          gte(p.invoiceDate, period.from),
          lte(p.invoiceDate, period.to),
        ),
      )
      .orderBy(asc(p.invoiceDate));
    head = ["Date", "Établissement", "Fournisseur", "Numéro", "Type", "HT", "TVA", "TTC", "Échéance", "Payée le"];
    rows = data.map(({ p: r, supplier }) => [
      frDate(r.invoiceDate),
      est.get(r.establishmentId) ?? "",
      supplier,
      r.invoiceNumber,
      r.kind === "credit_note" ? "Avoir" : "Facture",
      csvAmount(r.totalHt),
      csvAmount(r.totalVat),
      csvAmount(r.totalTtc),
      frDate(r.dueDate),
      frDate(r.paidAt),
    ]);
  } else if (code === "banque") {
    const t = schema.bankTransactions;
    const data = await dbx
      .select({ t, account: schema.bankAccounts.name })
      .from(t)
      .innerJoin(schema.bankAccounts, eq(schema.bankAccounts.id, t.accountId))
      .where(
        and(
          eq(t.organizationId, ctx.organizationId),
          inArray(t.establishmentId, ids),
          gte(t.bookingDate, period.from),
          lte(t.bookingDate, period.to),
          isNull(schema.bankAccounts.archivedAt),
        ),
      )
      .orderBy(asc(t.bookingDate));
    head = ["Date", "Établissement", "Compte", "Libellé", "Montant", "Catégorie", "Note"];
    rows = data.map(({ t: r, account }) => [
      frDate(r.bookingDate),
      est.get(r.establishmentId) ?? "",
      account,
      r.label,
      csvAmount(r.amount),
      bankCategoryLabel(r.category),
      r.note,
    ]);
  } else {
    const q = schema.quotes;
    const data = await dbx
      .select()
      .from(q)
      .where(
        and(
          eq(q.organizationId, ctx.organizationId),
          inArray(q.establishmentId, ids),
          gte(q.issuedOn, period.from),
          lte(q.issuedOn, period.to),
        ),
      )
      .orderBy(asc(q.issuedOn));
    head = [
      "Numéro",
      "Date",
      "Établissement",
      "Client",
      "Société",
      "Objet",
      "Date de l'événement",
      "Personnes",
      "HT",
      "TVA",
      "TTC",
      "Acompte",
      "Acompte reçu le",
      "Statut",
    ];
    rows = data.map((r) => [
      r.number,
      frDate(r.issuedOn),
      est.get(r.establishmentId) ?? "",
      r.clientName,
      r.clientCompany,
      r.title,
      frDate(r.eventDate),
      r.guests,
      csvAmount(r.totalHt),
      csvAmount(r.totalVat),
      csvAmount(r.totalTtc),
      csvAmount(r.depositAmount),
      frDate(r.depositReceivedOn),
      quoteStatusLabel(r.status),
    ]);
  }
  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "report.export",
    entityType: "report",
    after: { code, period, establishments: ids.length },
  });
  return { base, label: def.label, head, rows };
}

/* ───────── Envoi automatique ───────── */

/** Heures d'envoi possibles (Paris), au quart d'heure : le planificateur passe toutes les 15 minutes. Même règle que la contrainte SQL. */
export const SEND_TIMES: readonly string[] = Array.from(
  { length: (22 - 5 + 1) * 4 },
  (_, i) => `${String(5 + Math.floor(i / 4)).padStart(2, "0")}:${String((i % 4) * 15).padStart(2, "0")}`,
);
export const DEFAULT_REPORT_NAME = "Rapport de gestion";
export const CLOSING_REPORT_NAME = "Rapport de fermeture";
/** Types de rapport programmables (v0.89) : le rapport de fermeture est quotidien (veille) et porte sur un seul établissement. */
export const REPORT_KINDS = [
  { code: "gestion", label: "Rapport de gestion" },
  { code: "fermeture", label: "Rapport de fermeture (un établissement, la veille, jours cochés)" },
  { code: "groupe", label: "Résumé du groupe (tous les établissements, jour et heure choisis)" },
] as const;
export const GROUP_SUMMARY_NAME = "Résumé du groupe";
/**
 * Résumé du groupe (v0.119) : programmable par la direction (droit « reports.manage ») et par les gérants, à la demande du
 * porteur (30/11/2026). Établi avec les droits de la personne qui l'a programmé.
 */
export const canScheduleGroupSummary = (ctx: AccessContext) =>
  hasPermission(ctx, "reports.manage") || (ctx.role === "manager" && hasPermission(ctx, "dashboard.view"));
const canManageSchedule = (ctx: AccessContext, kind: string | null | undefined) =>
  kind === "groupe" ? canScheduleGroupSummary(ctx) : hasPermission(ctx, "reports.manage");
export type ReportKind = (typeof REPORT_KINDS)[number]["code"];
export const FREQUENCIES = [
  { code: "monthly", label: "Chaque mois (le 1er, mois écoulé)" },
  { code: "weekly", label: "Chaque lundi (semaine écoulée)" },
  { code: "daily", label: "Chaque jour choisi (journée de la veille)" },
] as const;
export const WEEKDAYS = [
  { n: 1, label: "Lundi", short: "lun." },
  { n: 2, label: "Mardi", short: "mar." },
  { n: 3, label: "Mercredi", short: "mer." },
  { n: 4, label: "Jeudi", short: "jeu." },
  { n: 5, label: "Vendredi", short: "ven." },
  { n: 6, label: "Samedi", short: "sam." },
  { n: 7, label: "Dimanche", short: "dim." },
] as const;
const bool = (d: boolean) =>
  z
    .union([z.boolean(), z.string()])
    .optional()
    .nullable()
    .transform((v) =>
      v === undefined || v === null ? d : typeof v === "boolean" ? v : v === "on" || v === "true" || v === "1",
    );

export const scheduleSchema = z
  .object({
    kind: z
      .enum(["gestion", "fermeture", "groupe"], { message: "Type de rapport invalide" })
      .optional()
      .nullable()
      .transform((v) => v ?? "gestion"),
    name: z
      .string()
      .trim()
      .optional()
      .nullable()
      .transform((v) => v || DEFAULT_REPORT_NAME)
      .refine((v) => v.length >= 2 && v.length <= 80, "Nom du rapport : 2 à 80 caractères"),
    establishmentId: z
      .string()
      .uuid()
      .optional()
      .nullable()
      .or(z.literal(""))
      .transform((v) => v || null),
    frequency: z.enum(["daily", "weekly", "monthly"], { message: "Fréquence invalide" }),
    sendTime: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || "07:00")
      .refine((v) => SEND_TIMES.includes(v), "Heure d'envoi : entre 05:00 et 22:45, au quart d'heure"),
    weekdays: z
      .array(z.union([z.number(), z.string()]))
      .optional()
      .nullable()
      .transform((a, c) => {
        const out = [...new Set((a ?? []).map((x) => Number(x)))].sort((x, y) => x - y);
        if (out.some((x) => !Number.isInteger(x) || x < 1 || x > 7)) {
          c.addIssue({ code: "custom", message: "Jour de la semaine invalide" });
          return z.NEVER;
        }
        return out;
      }),
    attachPdf: bool(true),
    notifyInApp: bool(true),
    recipients: z
      .string()
      .transform((v) => [
        ...new Set(
          v
            .split(/[\s,;]+/)
            .map((x) => x.trim().toLowerCase())
            .filter(Boolean),
        ),
      ])
      .refine((a) => a.length >= 1 && a.length <= 10, "Entre 1 et 10 adresses")
      .refine((a) => a.every((x) => z.string().email().safeParse(x).success), "Adresse e-mail invalide"),
    /** Rapport personnalisé (v0.167) : indicateurs dans l'ordre choisi ; vide = rapport complet. */
    indicators: z
      .union([z.array(z.string()), z.string()])
      .optional()
      .nullable()
      .transform((v, c) => {
        const a = [
          ...new Set((Array.isArray(v) ? v : (v ?? "").split(/[,;\s]+/)).map((x) => x.trim()).filter(Boolean)),
        ];
        if (a.some((k) => !isReportIndicator(k))) {
          c.addIssue({ code: "custom", message: "Indicateur de rapport inconnu" });
          return z.NEVER;
        }
        return a.length ? a : null;
      }),
    audience: z
      .string()
      .optional()
      .nullable()
      .transform((v, c) => {
        if (!v) return null;
        if (!isReportAudience(v)) {
          c.addIssue({ code: "custom", message: "Public du rapport invalide" });
          return z.NEVER;
        }
        return v;
      }),
    conditionIndicator: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null),
    conditionOp: z
      .string()
      .optional()
      .nullable()
      .transform((v) => v || null),
    conditionValue: z
      .string()
      .optional()
      .nullable()
      .transform((v) => (v ?? "").replace(/\s/g, "").replace("€", "").replace("%", "").replace(",", ".") || null),
  })
  .transform((v, c) => {
    // Condition d'envoi (REPORT-CUSTOM-003) : indicateur chiffré, « sous » ou « au-dessus de », valeur décimale.
    let sendCondition: SendCondition | null = null;
    if (v.conditionIndicator || v.conditionValue) {
      const ind = REPORT_INDICATORS.find((i) => i.key === v.conditionIndicator);
      if (!ind?.numeric) {
        c.addIssue({
          code: "custom",
          message: "Condition d'envoi : choisissez un indicateur chiffré",
          path: ["conditionIndicator"],
        });
        return z.NEVER;
      }
      if (v.conditionOp !== "lt" && v.conditionOp !== "gt") {
        c.addIssue({
          code: "custom",
          message: "Condition d'envoi : « sous » ou « au-dessus de »",
          path: ["conditionOp"],
        });
        return z.NEVER;
      }
      if (!v.conditionValue || !/^-?\d{1,9}(\.\d{1,4})?$/.test(v.conditionValue)) {
        c.addIssue({
          code: "custom",
          message: "Condition d'envoi : valeur chiffrée attendue (ex. 30 ou 1500,50)",
          path: ["conditionValue"],
        });
        return z.NEVER;
      }
      sendCondition = { indicator: ind.key, op: v.conditionOp, value: v.conditionValue };
    }
    if (v.kind !== "gestion" && (v.indicators || v.audience || sendCondition)) {
      c.addIssue({
        code: "custom",
        message: "Indicateurs, public et condition : rapport de gestion uniquement",
        path: ["kind"],
      });
      return z.NEVER;
    }
    const { conditionIndicator: _i, conditionOp: _o, conditionValue: _v, ...rest } = v;
    return { ...rest, sendCondition };
  })
  .transform((v, c) => {
    if (v.kind === "fermeture" && v.frequency !== "daily") {
      c.addIssue({
        code: "custom",
        message: "Rapport de fermeture : envoi quotidien uniquement (jours cochés)",
        path: ["frequency"],
      });
      return z.NEVER;
    }
    if (v.kind === "fermeture" && !v.establishmentId) {
      c.addIssue({
        code: "custom",
        message: "Rapport de fermeture : choisissez un établissement",
        path: ["establishmentId"],
      });
      return z.NEVER;
    }
    if (v.kind === "groupe" && v.frequency === "weekly" && v.weekdays.length !== 1) {
      c.addIssue({ code: "custom", message: "Résumé hebdomadaire : choisissez le jour d'envoi", path: ["weekdays"] });
      return z.NEVER;
    }
    if (v.frequency === "daily" && !v.weekdays.length) {
      c.addIssue({ code: "custom", message: "Envoi quotidien : cochez au moins un jour", path: ["weekdays"] });
      return z.NEVER;
    }
    const name =
      v.kind === "fermeture" && v.name === DEFAULT_REPORT_NAME
        ? CLOSING_REPORT_NAME
        : v.kind === "groupe" && v.name === DEFAULT_REPORT_NAME
          ? GROUP_SUMMARY_NAME
          : v.name;
    // Résumé du groupe : tous les établissements accessibles, sans PDF ; l'hebdomadaire garde son jour d'envoi.
    if (v.kind === "groupe")
      return {
        ...v,
        name,
        establishmentId: null,
        attachPdf: false,
        weekdays: v.frequency === "monthly" ? null : v.weekdays,
      };
    return { ...v, name, weekdays: v.frequency === "daily" ? v.weekdays : null };
  });

/** Libellé d'un envoi programmé : « Rapport de gestion · chaque lundi à 07:00 ». */
export function scheduleLabel(s: {
  name: string;
  frequency: string;
  sendTime: string;
  weekdays: number[] | null;
  kind?: string | null;
}) {
  const wd = (n: number | undefined) => WEEKDAYS.find((w) => w.n === n)?.label.toLowerCase() ?? "lundi";
  const f =
    s.kind === "fermeture"
      ? "fermeture de la veille"
      : s.frequency === "weekly"
        ? `chaque ${s.kind === "groupe" ? wd(s.weekdays?.[0]) : "lundi"} (semaine écoulée)`
        : s.frequency === "daily"
          ? "chaque jour choisi (veille)"
          : "chaque mois (mois écoulé)";
  const days =
    s.frequency === "daily" && s.weekdays?.length
      ? ` · ${s.weekdays.length === 7 ? "tous les jours" : s.weekdays.map((n) => WEEKDAYS.find((w) => w.n === n)?.short ?? n).join(" ")}`
      : "";
  return `${s.name} · ${f} à ${s.sendTime}${days}`;
}

export async function listSchedules(ctx: AccessContext, dbx: DB = defaultDb, opts: { kind?: ReportKind } = {}) {
  if (opts.kind === "groupe") {
    if (!canScheduleGroupSummary(ctx)) throw new PermissionDeniedError("reports.manage");
    return dbx
      .select({ s: schema.reportSchedules, establishment: schema.establishments.name })
      .from(schema.reportSchedules)
      .leftJoin(schema.establishments, eq(schema.establishments.id, schema.reportSchedules.establishmentId))
      .where(
        and(eq(schema.reportSchedules.organizationId, ctx.organizationId), eq(schema.reportSchedules.kind, "groupe")),
      )
      .orderBy(asc(schema.reportSchedules.createdAt));
  }
  assertPermission(ctx, "reports.manage");
  return dbx
    .select({ s: schema.reportSchedules, establishment: schema.establishments.name })
    .from(schema.reportSchedules)
    .leftJoin(schema.establishments, eq(schema.establishments.id, schema.reportSchedules.establishmentId))
    .where(eq(schema.reportSchedules.organizationId, ctx.organizationId))
    .orderBy(asc(schema.reportSchedules.createdAt));
}

export async function addSchedule(ctx: AccessContext, input: z.input<typeof scheduleSchema>, dbx: DB = defaultDb) {
  if (!canManageSchedule(ctx, input.kind)) throw new PermissionDeniedError("reports.manage");
  const v = scheduleSchema.parse(input);
  if (v.establishmentId) {
    const ids = await resolveEstablishmentScope(ctx, v.establishmentId, dbx);
    if (!ids.length) throw new PermissionDeniedError("establishment");
  }
  const [row] = await dbx
    .insert(schema.reportSchedules)
    .values({
      organizationId: ctx.organizationId,
      establishmentId: v.establishmentId,
      kind: v.kind,
      name: v.name,
      frequency: v.frequency,
      sendTime: v.sendTime,
      weekdays: v.weekdays,
      attachPdf: v.attachPdf,
      notifyInApp: v.notifyInApp,
      recipients: v.recipients,
      indicators: v.indicators,
      audience: v.audience,
      sendCondition: v.sendCondition,
      createdBy: ctx.userId,
    })
    .returning();
  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "report.schedule",
    entityType: "report",
    entityId: row!.id,
    after: {
      kind: v.kind,
      name: v.name,
      frequency: v.frequency,
      sendTime: v.sendTime,
      weekdays: v.weekdays,
      attachPdf: v.attachPdf,
      notifyInApp: v.notifyInApp,
      recipients: v.recipients.length,
      indicators: v.indicators,
      audience: v.audience,
      sendCondition: v.sendCondition,
    },
  });
  return row!;
}

export async function removeSchedule(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ReportError("Envoi introuvable.", { code: "introuvable" });
  const [cur] = await dbx
    .select({ kind: schema.reportSchedules.kind })
    .from(schema.reportSchedules)
    .where(and(eq(schema.reportSchedules.id, id), eq(schema.reportSchedules.organizationId, ctx.organizationId)));
  if (!canManageSchedule(ctx, cur?.kind ?? null)) throw new PermissionDeniedError("reports.manage");
  const r = await dbx
    .delete(schema.reportSchedules)
    .where(and(eq(schema.reportSchedules.id, id), eq(schema.reportSchedules.organizationId, ctx.organizationId)))
    .returning({ id: schema.reportSchedules.id });
  if (!r.length) throw new ReportError("Envoi introuvable.", { code: "introuvable" });
  await writeAudit(dbx, {
    organizationId: ctx.organizationId,
    userId: ctx.userId,
    action: "report.unschedule",
    entityType: "report",
    entityId: id,
  });
}

/** Période due pour un envoi : la veille (quotidien), la semaine écoulée (à partir du lundi) ou le mois écoulé (à partir du 1er). */
export function duePeriod(frequency: string, today: string): Period {
  if (frequency === "daily") {
    const y = addDaysIso(today, -1);
    return { from: y, to: y };
  }
  return frequency === "weekly" ? lastWeek(today) : lastMonth(today);
}

/** Heure de Paris à partir de laquelle un envoi quotidien manqué peut être rattrapé (borne basse des heures d'envoi). */
export const CATCH_UP_FROM = "05:00";
/** Instant en heure de Paris, « AAAA-MM-JJ HH:MM » (comparable à une occurrence « jour heure »). */
function parisStamp(d: Date): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/Paris",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

/** PDF joint au plus : au-delà, l'e-mail garde le lien et le dit (contrainte email_attachments_size_ck). */
export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;

/** Rattrapage d'un envoi quotidien manqué (K-142) : occurrence (jour et heure de Paris) qui n'a pas pu partir. */
export type CatchUpInfo = { occurrence: string; sendTime: string } | null;
/** Suffixe d'objet et ligne d'explication d'un envoi rattrapé (rapport de gestion et rapport de fermeture). */
const catchUpSubject = (c: CatchUpInfo) => (c ? " (envoi rattrapé)" : "");
const catchUpLine = (c: CatchUpInfo) =>
  c
    ? `Envoi rattrapé : ALTAIR était indisponible à l'heure prévue (${c.occurrence.slice(8, 10)}/${c.occurrence.slice(5, 7)} ${c.sendTime}).\n\n`
    : "";

function reportMail(
  r: ManagementReport,
  link: string | null,
  sender: string,
  name = DEFAULT_REPORT_NAME,
  pdf: "joint" | "trop_lourd" | "non" = "non",
  catchUp: CatchUpInfo = null,
) {
  const lines = r.sections.flatMap((s) => [
    `\n${s.title}`,
    ...s.lines
      .slice(0, 6)
      .map(
        (l) =>
          `- ${l.label} : ${l.value}${l.previous ? ` (avant : ${l.previous})` : ""}${l.lastYear ? ` (N-1 : ${l.lastYear})` : ""}`,
      ),
    ...(s.table && !s.lines.length ? s.table.rows.slice(0, 5).map((row) => `- ${row.join(" : ")}`) : []),
  ]);
  return {
    subject: `${name} : ${r.label}${catchUpSubject(catchUp)}`,
    text: `Bonjour,\n\n${catchUpLine(catchUp)}Voici l'essentiel de ${r.label} (${r.establishments.join(", ")}). Chiffres estimés à partir des données d'ALTAIR, hors comptabilité officielle.\n${lines.join("\n")}\n\n${pdf === "joint" ? "Le rapport complet est joint en PDF. " : pdf === "trop_lourd" ? "Le PDF dépasse 5 Mo : il n'est pas joint, ouvrez-le dans ALTAIR. " : ""}Le rapport complet (PDF) et les exports pour Excel : ${link ?? "ALTAIR › Rapports"}\n\n${sender}\n— Envoyé avec ALTAIR.`,
  };
}

/**
 * Envoie les rapports programmés dont la période est échue et pas encore envoyée (appelé toutes les 15 minutes par le planificateur).
 * Le rapport est établi avec les droits de la personne qui a programmé l'envoi (rôle et établissements autorisés,
 * relus à chaque envoi) ; si elle a quitté l'organisation, est désactivée ou n'a plus le droit de programmer, rien n'est envoyé.
 * `opts` (planificateur) : heure et jour de Paris ; un envoi ne part qu'à partir de son heure, et pour « daily » les jours cochés.
 * Sans `opts` : pas de contrôle d'heure ni de jour (compatibilité). Arrêt d'urgence des automatisations : rien n'est envoyé
 * ni réservé (l'envoi part après la reprise si la période est encore due).
 * Rattrapage du quotidien (K-142, ADR-109, seulement avec `opts.hhmm`) : si l'occurrence la plus récente déjà passée est un
 * jour antérieur (serveur arrêté à l'heure prévue), sa période (veille de l'occurrence) part une seule fois, à partir de 5 h,
 * marquée « envoi rattrapé » ; jamais pour une occurrence antérieure à la création de l'envoi, ni si l'arrêt d'urgence a été
 * levé après l'occurrence (un rapport retenu par l'arrêt n'est pas rattrapé). Hebdomadaire et mensuel : inchangés (déjà dus
 * tant que la période n'est pas envoyée).
 */
export async function runDueSchedules(
  today: string,
  appUrl: string | null,
  dbx: DB = defaultDb,
  opts?: {
    hhmm?: string;
    isoWeekday?: number;
    /** Tests : appelé juste avant la transaction de réservation (simule un arrêt d'urgence pendant la préparation). */ beforeClaim?: () => Promise<void>;
  },
): Promise<{ sent: number; skipped: number }> {
  let sent = 0,
    skipped = 0;
  const due = await dbx
    .select({
      s: schema.reportSchedules,
      disabledAt: schema.users.disabledAt,
      isDemo: schema.organizations.isDemo,
      orgName: schema.organizations.name,
    })
    .from(schema.reportSchedules)
    .innerJoin(schema.users, eq(schema.users.id, schema.reportSchedules.createdBy))
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.reportSchedules.organizationId))
    .where(eq(schema.reportSchedules.active, true));
  const orgs = new Set<string>();
  const paused = new Map<string, boolean>();
  const resumedAt = new Map<string, string | null>();
  for (const { s, disabledAt, isDemo, orgName } of due) {
    let period: Period,
      catchUp: CatchUpInfo = null;
    if (s.frequency === "daily" && opts?.hhmm) {
      const occ = dailyOccurrence(today, opts.hhmm, s.sendTime, s.weekdays ?? []);
      if (!occ) continue;
      period = occ.period;
      if (occ.catchUp) {
        if (opts.hhmm < CATCH_UP_FROM) continue; // pas d'envoi rattrapé la nuit
        catchUp = { occurrence: occ.occurrence, sendTime: s.sendTime };
      }
    } else {
      if (opts?.hhmm && s.sendTime > opts.hhmm) continue;
      if (s.frequency === "daily" && opts?.isoWeekday && !(s.weekdays ?? []).includes(opts.isoWeekday)) continue;
      // Résumé hebdomadaire du groupe : à partir du jour choisi (rattrapé plus tard dans la même semaine si ALTAIR était arrêté).
      if (
        s.kind === "groupe" &&
        s.frequency === "weekly" &&
        opts?.isoWeekday &&
        opts.isoWeekday < (s.weekdays?.[0] ?? 1)
      )
        continue;
      period = duePeriod(s.frequency, today);
    }
    if (s.lastPeriodFrom && s.lastPeriodFrom >= period.from) continue;
    if (catchUp) {
      const at = `${catchUp.occurrence} ${catchUp.sendTime}`;
      // Occurrence antérieure à la création de l'envoi : rien à rattraper.
      if (parisStamp(s.createdAt) > at) continue;
      // Arrêt d'urgence levé après l'occurrence : le rapport a été retenu par l'arrêt, il n'est pas rattrapé.
      if (!resumedAt.has(s.organizationId)) {
        const [r] = await dbx
          .select({ at: sql<Date | null>`max(${schema.auditLog.createdAt})` })
          .from(schema.auditLog)
          .where(
            and(eq(schema.auditLog.organizationId, s.organizationId), eq(schema.auditLog.action, "automation.resume")),
          );
        resumedAt.set(s.organizationId, r?.at ? parisStamp(new Date(r.at)) : null);
      }
      const resumed = resumedAt.get(s.organizationId);
      if (resumed && resumed >= at) {
        skipped++;
        continue;
      }
    }
    // Lecture rapide (évite de construire un rapport inutile) ; une fois l'arrêt vu, il vaut pour tout le passage. Relu dans la réservation.
    if (!paused.get(s.organizationId)) {
      const [st] = await dbx
        .select({ paused: schema.automationSettings.paused })
        .from(schema.automationSettings)
        .where(eq(schema.automationSettings.organizationId, s.organizationId));
      paused.set(s.organizationId, !!st?.paused);
    }
    if (paused.get(s.organizationId)) {
      skipped++;
      continue;
    }
    if (isDemo || disabledAt) {
      skipped++;
      continue;
    }
    const cfg = await activeMailConfig(s.organizationId, dbx);
    if (!cfg) {
      skipped++;
      continue;
    }
    try {
      // Droits réels de la personne (dont la restriction à certains établissements), jamais « tous les établissements » par défaut.
      const ctx = await loadAccessContext(s.createdBy, s.organizationId, dbx);
      if (!ctx || !canManageSchedule(ctx, s.kind)) {
        skipped++;
        continue;
      }
      // Rapport de fermeture (v0.89) : la veille (période quotidienne), un seul établissement (contrainte SQL), mêmes garde-fous.
      const closing = s.kind === "fermeture";
      if (closing && (!s.establishmentId || s.frequency !== "daily")) {
        skipped++;
        continue;
      }
      const gate: { condition: { met: boolean; value: string | null } | null } = { condition: null };
      const built =
        s.kind === "groupe"
          ? await (async () => {
              const g = await groupSummary(ctx, orgName, period, today, (cfg.appUrl || appUrl) ?? "", dbx);
              const path = `/groupe?${new URLSearchParams({ from: period.from, to: period.to, cmp: "precedente" })}`;
              return {
                label: periodLabel(period),
                path,
                sms: g.sms,
                pdf: async () => new Uint8Array(),
                mail: () => ({
                  subject: `${s.name} : ${periodLabel(period)}${catchUpSubject(catchUp)}`,
                  text: `${catchUpLine(catchUp)}${g.summary.text}\n\n${cfg.senderName}\n— Envoyé avec ALTAIR.`,
                }),
              };
            })()
          : closing
            ? await (async () => {
                // Horloge cohérente avec `today` (le planificateur passe le jour de Paris courant ; les tests, un jour fixe).
                const now = todayParis() === today ? new Date() : new Date(`${today}T12:00:00Z`);
                const c = await closingReport(ctx, s.establishmentId!, period.from, now, dbx);
                return {
                  label: c.label,
                  path: `/rapports/fermeture?${new URLSearchParams({ e: s.establishmentId!, jour: period.from })}`,
                  pdf: () => closingReportPdf(c, orgName, s.name),
                  mail: (link: string | null, pdfState: "joint" | "trop_lourd" | "non") =>
                    closingMail(c, link, cfg.senderName, s.name, pdfState, catchUp),
                };
              })()
            : await (async () => {
                const full = await managementReport(ctx, s.establishmentId ?? "all", period, today, dbx);
                // Condition d'envoi (REPORT-CUSTOM-003) évaluée sur le rapport complet, avant le filtre des indicateurs.
                gate.condition = conditionMet(full.sections, s.sendCondition ?? null);
                const r =
                  s.indicators?.length || s.audience
                    ? customizeReport(full, s.indicators ?? null, s.audience ?? null)
                    : full;
                const q = new URLSearchParams({
                  p: "perso",
                  du: period.from,
                  au: period.to,
                  ...(s.establishmentId ? { e: s.establishmentId } : {}),
                  ...(s.indicators?.length ? { ind: s.indicators.join(",") } : {}),
                  ...(s.audience ? { public: s.audience } : {}),
                });
                return {
                  label: r.label,
                  path: `/rapports?${q}`,
                  pdf: () => reportPdf(r, orgName, s.name),
                  mail: (link: string | null, pdfState: "joint" | "trop_lourd" | "non") =>
                    reportMail(r, link, cfg.senderName, s.name, pdfState, catchUp),
                };
              })();
      const condition = gate.condition;
      if (condition && !condition.met) {
        // Condition non remplie (ou donnée manquante) : période marquée traitée sans envoi, journalisée.
        await dbx.transaction(async (tx) => {
          const claimed = await tx
            .update(schema.reportSchedules)
            .set({ lastPeriodFrom: period.from })
            .where(
              and(
                eq(schema.reportSchedules.id, s.id),
                sql`(${schema.reportSchedules.lastPeriodFrom} IS NULL OR ${schema.reportSchedules.lastPeriodFrom} < ${period.from})`,
              ),
            )
            .returning({ id: schema.reportSchedules.id });
          if (claimed.length)
            await writeAudit(tx, {
              organizationId: s.organizationId,
              userId: null,
              action: "report.skipped_condition",
              entityType: "report",
              entityId: s.id,
              after: { period, condition: s.sendCondition, value: condition.value },
            });
        });
        skipped++;
        continue;
      }
      const pdf = s.attachPdf ? Buffer.from(await built.pdf()) : null;
      const pdfState = !pdf
        ? ("non" as const)
        : pdf.length > MAX_ATTACHMENT_BYTES
          ? ("trop_lourd" as const)
          : ("joint" as const);
      const link = cfg.appUrl || appUrl ? `${cfg.appUrl || appUrl}${built.path}` : null;
      await opts?.beforeClaim?.();
      await dbx.transaction(async (tx) => {
        // Arrêt d'urgence relu (et verrouillé) au moment de réserver : un arrêt pendant la préparation du rapport ou du PDF bloque l'envoi.
        const [stop] = await tx
          .select({ paused: schema.automationSettings.paused })
          .from(schema.automationSettings)
          .where(eq(schema.automationSettings.organizationId, s.organizationId))
          .for("share");
        if (stop?.paused) {
          paused.set(s.organizationId, true);
          skipped++;
          return;
        }
        const claimed = await tx
          .update(schema.reportSchedules)
          .set({ lastPeriodFrom: period.from, lastSentAt: new Date() })
          .where(
            and(
              eq(schema.reportSchedules.id, s.id),
              sql`(${schema.reportSchedules.lastPeriodFrom} IS NULL OR ${schema.reportSchedules.lastPeriodFrom} < ${period.from})`,
            ),
          )
          .returning({ id: schema.reportSchedules.id });
        if (!claimed.length) return;
        // Un seul PDF stocké, partagé par tous les destinataires ; contenu vidé après l'envoi (purgeSentAttachments).
        const [att] =
          pdf && pdfState === "joint"
            ? await tx
                .insert(schema.emailAttachments)
                .values({
                  organizationId: s.organizationId,
                  fileName: `${
                    s.name
                      .replace(/[^\p{L}\p{N} _-]/gu, "")
                      .trim()
                      .replace(/\s+/g, "-")
                      .toLowerCase() || "rapport"
                  }-${period.from}${period.to !== period.from ? `-${period.to}` : ""}.pdf`,
                  content: pdf,
                  size: pdf.length,
                })
                .returning({ id: schema.emailAttachments.id })
            : [];
        for (const to of s.recipients)
          await enqueueMail(
            tx,
            s.organizationId,
            { kind: "rapport", to, attachmentId: att?.id ?? null, ...built.mail(link, pdfState) },
            cfg,
          );
        let notified = 0;
        // Résumé du groupe : les membres destinataires le reçoivent aussi selon leurs choix du centre de notifications (SMS, téléphone).
        const groupe = s.kind === "groupe";
        if (s.notifyInApp || groupe) {
          // Cloche : la personne qui a programmé l'envoi et les membres dont l'adresse figure parmi les destinataires.
          const people = await tx
            .select({ id: schema.users.id })
            .from(schema.memberships)
            .innerJoin(schema.users, eq(schema.users.id, schema.memberships.userId))
            .where(
              and(
                eq(schema.memberships.organizationId, s.organizationId),
                isNull(schema.users.disabledAt),
                sql`(${s.notifyInApp ? sql`${schema.users.id} = ${s.createdBy}` : sql`false`} OR lower(${schema.users.email}) IN (${sql.join(
                  s.recipients.map((x) => sql`${x}`),
                  sql`, `,
                )}))`,
              ),
            );
          if (people.length)
            await dispatchNotification(
              tx,
              s.organizationId,
              people.map((p) => p.id),
              {
                category: groupe ? "resume_groupe" : "rapports",
                kind: groupe ? "resume_groupe" : "rapport",
                sms: "sms" in built && typeof built.sms === "string" ? built.sms : null,
                title: `${s.name} : ${built.label}`,
                body: `${catchUp ? "Envoi rattrapé (ALTAIR était indisponible à l'heure prévue). " : ""}Envoyé par e-mail à ${s.recipients.length} destinataire(s)${pdfState === "joint" ? ", PDF joint" : ""}.`,
                href: built.path,
              },
            );
          notified = people.length;
        }
        await writeAudit(tx, {
          organizationId: s.organizationId,
          userId: null,
          action: "report.sent",
          entityType: "report",
          entityId: s.id,
          after: {
            kind: s.kind,
            period,
            recipients: s.recipients.length,
            attached: pdfState === "joint",
            notified,
            ...(catchUp ? { catchUp: true, occurrence: catchUp.occurrence } : {}),
          },
        });
        sent++;
        orgs.add(s.organizationId);
      });
    } catch (e) {
      skipped++;
      console.error("[rapports] envoi programmé", s.id, e);
    }
  }
  for (const o of orgs) await deliverOutbox(o, dbx);
  return { sent, skipped };
}
