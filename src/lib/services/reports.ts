/**
 * Rapports (lot 8, étape 3) : rapport de gestion d'une période (PDF), exports CSV pour Excel ou le comptable,
 * et envoi automatique par e-mail chaque lundi (semaine écoulée) ou le 1er du mois (mois écoulé).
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
import { csvAmount, csvDoc, lastMonth, lastWeek, periodLabel, previousPeriod, sameLastYear } from "@/lib/reports/period";
import { getOperatingResult } from "./reporting";
import { treasury } from "./bank";
import { dueDocuments } from "./business-docs";
import { activeMailConfig, deliverOutbox, enqueueMail } from "./mail";
import { listEstablishments } from "./structure";
import { resolveEstablishmentScope } from "./scope";
import { writeAudit } from "./audit";
import { loadAccessContext } from "./access";
import { todayParis } from "@/lib/web/scope";

export class ReportError extends Error {}

export interface ReportLine { label: string; value: string; previous?: string | null; lastYear?: string | null; note?: string | null }
export interface ReportSection { title: string; lines: ReportLine[]; table?: { columns: string[]; rows: string[][] } }

const eur = (v: string | null) => (v === null ? "Donnée manquante" : formatEUR(Money.of(v)));
const show = (f: Figure) => (f.value === null ? "Donnée manquante" : f.unit === "EUR" || f.unit === "EUR_per_cover" ? formatEUR(Money.of(f.value)) : f.unit === "percent" ? `${f.value.replace(".", ",")} %` : f.value);
const statusNote = (f: Figure) => (f.value === null ? f.warnings[0] ?? null : DATA_STATUS_LABEL[f.status]);
const frDate = (iso: string | null) => (iso ? iso.split("-").reverse().join("/") : "");

/** Rapport de gestion : sections selon les droits du rôle. */
export async function managementReport(ctx: AccessContext, selection: string | "all", period: Period, today: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "dashboard.view");
  const ids = await resolveEstablishmentScope(ctx, selection, dbx);
  if (!ids.length) throw new ReportError("Aucun établissement accessible.");
  const names = (await listEstablishments(ctx, dbx)).filter((r) => ids.includes(r.e.id)).map((r) => r.e.name);
  const can = (p: Parameters<typeof hasPermission>[1]) => hasPermission(ctx.role, p);
  const sections: ReportSection[] = [];

  if (can("finance.view") && can("sales.view")) {
    const [r, prev, ly] = await Promise.all([getOperatingResult(ctx, ids, period, dbx), getOperatingResult(ctx, ids, previousPeriod(period), dbx), getOperatingResult(ctx, ids, sameLastYear(period), dbx)]);
    type K = "revenueHt" | "revenueTtc" | "covers" | "averageTicketTtc" | "chargesHt" | "operatingResult" | "operatingMargin" | "foodCostRatio" | "laborCostRatio" | "primeCostRatio";
    const line = (k: K): ReportLine => ({ label: r[k].label, value: show(r[k]), previous: prev[k].value === null ? null : show(prev[k]), lastYear: ly[k].value === null ? null : show(ly[k]), note: statusNote(r[k]) });
    sections.push({
      title: "Ventes et résultat estimé",
      lines: (["revenueHt", "revenueTtc", "covers", "averageTicketTtc", "chargesHt", "operatingResult", "operatingMargin", "foodCostRatio", "laborCostRatio", "primeCostRatio"] as const).map(line),
      table: r.chargesByCategory.length ? { columns: ["Charges par catégorie", "Montant HT"], rows: r.chargesByCategory.map((c) => [c.label, eur(c.amountHt)]) } : undefined,
    });
  }

  if (can("bank.view") && ids.length === 1) {
    const t = await treasury(ctx, ids[0]!, today, 30, {}, dbx);
    if (t.hasData) {
      sections.push({ title: "Trésorerie (aujourd'hui et 30 prochains jours)", lines: [
        { label: t.figures.balance.label, value: show(t.figures.balance), note: statusNote(t.figures.balance) },
        { label: t.figures.low.label, value: show(t.figures.low), note: `${DATA_STATUS_LABEL.forecast} · ${frDate(t.low.date)}` },
        { label: t.figures.end.label, value: show(t.figures.end), note: DATA_STATUS_LABEL.forecast },
        { label: t.figures.payables.label, value: show(t.figures.payables), note: null },
      ] });
      const tx = schema.bankTransactions;
      const cats = await dbx.select({ category: tx.category, total: sql<string>`sum(${tx.amount})`, n: sql<number>`count(*)::int` }).from(tx)
        .where(and(eq(tx.organizationId, ctx.organizationId), eq(tx.establishmentId, ids[0]!), gte(tx.bookingDate, period.from), lte(tx.bookingDate, period.to))).groupBy(tx.category);
      if (cats.length) sections[sections.length - 1]!.table = { columns: ["Mouvements bancaires de la période", "Montant"], rows: cats.sort((a, b) => Money.of(a.total).compare(Money.of(b.total))).map((c) => [`${bankCategoryLabel(c.category)} (${c.n})`, eur(c.total)]) };
    }
  }

  if (can("quotes.view")) {
    const q = schema.quotes;
    const rows = await dbx.select({ status: q.status, ttc: q.totalTtc, acceptedAt: q.acceptedAt, sentAt: q.sentAt }).from(q)
      .where(and(eq(q.organizationId, ctx.organizationId), inArray(q.establishmentId, ids)));
    // Les périodes sont des dates calendaires de Paris : un devis envoyé le 1er à 00 h 30 (heure de Paris) appartient au 1er.
    const inP = (d: Date | null) => { if (!d) return false; const day = todayParis(d); return day >= period.from && day <= period.to; };
    const sent = rows.filter((r) => inP(r.sentAt)), accepted = rows.filter((r) => r.status === "accepte" && inP(r.acceptedAt));
    if (sent.length || accepted.length) sections.push({ title: "Devis", lines: [
      { label: "Devis envoyés", value: `${sent.length} · ${eur(Money.sum(sent.map((r) => Money.of(r.ttc))).toFixed())} TTC` },
      { label: "Devis acceptés", value: `${accepted.length} · ${eur(Money.sum(accepted.map((r) => Money.of(r.ttc))).toFixed())} TTC` },
    ] });
  }

  if (can("documents.view")) {
    const due = (await dueDocuments(ctx, ids, today, dbx)).filter((d) => d.due.state === "expired" || d.due.state === "soon");
    if (due.length) sections.push({ title: "Échéances à surveiller", lines: [], table: { columns: ["Document", "Échéance"], rows: due.map((d) => [`${d.title} (${docCategoryLabel(d.category)})`, `${frDate(d.expiresOn)} · ${dueLabel(d.due.state, d.due.days)}`]) } });
  }

  if (!sections.length) throw new ReportError("Votre rôle ne donne accès à aucune donnée de rapport.");
  return { period, previous: previousPeriod(period), lastYear: sameLastYear(period), label: periodLabel(period), establishments: names, sections, generatedAt: new Date() };
}

export type ManagementReport = Awaited<ReturnType<typeof managementReport>>;

export async function reportPdf(r: ManagementReport, organization: string) {
  const b: Block[] = [
    { kind: "title", text: `Rapport de gestion` },
    { kind: "para", text: `${r.label} · ${r.establishments.join(", ")}`, align: "center" },
    { kind: "para", text: `Établi le ${r.generatedAt.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "long", timeStyle: "short" })} par ALTAIR. Chiffres estimés à partir des données saisies et importées : ils ne remplacent pas la comptabilité officielle (Pennylane).`, size: 8, align: "center" },
  ];
  for (const s of r.sections) {
    b.push({ kind: "space", size: 6 }, { kind: "heading", text: s.title });
    if (s.lines.length) {
      const hasPrev = s.lines.some((l) => l.previous !== undefined);
      b.push({ kind: "table", size: 9, columns: hasPrev ? [{ label: "Indicateur", width: 28 }, { label: "Période", width: 17, align: "right" }, { label: "Période précédente", width: 17, align: "right" }, { label: "Un an avant (N-1)", width: 17, align: "right" }, { label: "Statut", width: 21 }]
        : [{ label: "Indicateur", width: 40 }, { label: "Valeur", width: 25, align: "right" }, { label: "Statut", width: 35 }],
        rows: s.lines.map((l) => (hasPrev ? [l.label, l.value, l.previous ?? "—", l.lastYear ?? "—", l.note ?? ""] : [l.label, l.value, l.note ?? ""])) });
    }
    if (s.table) b.push({ kind: "space", size: 4 }, { kind: "table", size: 9, columns: s.table.columns.map((c, i) => ({ label: c, width: i === 0 ? 65 : 35, align: i === 0 ? "left" as const : "right" as const })), rows: s.table.rows });
  }
  return renderPdf(b, { title: `Rapport de gestion ${r.label}`, author: organization, footer: `${organization} · rapport ${r.label}` });
}

/* ───────── Exports CSV ───────── */

export const EXPORTS = [
  { code: "ventes", label: "Ventes (lignes)", permission: "sales.view" },
  { code: "ventes_paiements", label: "Paiements de tickets (format v2)", permission: "sales.view" },
  { code: "achats", label: "Factures d'achat", permission: "purchases.view" },
  { code: "banque", label: "Opérations bancaires", permission: "bank.view" },
  { code: "devis", label: "Devis", permission: "quotes.view" },
] as const;
export type ExportCode = (typeof EXPORTS)[number]["code"];

export async function exportCsv(ctx: AccessContext, code: string, selection: string | "all", period: Period, dbx: DB = defaultDb): Promise<{ fileName: string; body: string }> {
  const t = await exportTable(ctx, code, selection, period, dbx);
  return { fileName: `${t.base}.csv`, body: csvDoc(t.head, t.rows) };
}

/** Colonnes affichées en euros dans le fichier Excel. */
const MONEY_COLUMNS = ["HT", "TVA", "TTC", "Montant", "Acompte", "Remise TTC", "Offert TTC"] as const;

/** Même export au format Excel (.xlsx) : montants en euros, dates en vraies dates, en-tête figé avec filtres. */
export async function exportXlsx(ctx: AccessContext, code: string, selection: string | "all", period: Period, dbx: DB = defaultDb): Promise<{ fileName: string; body: Uint8Array }> {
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
    const canTeam = hasPermission(ctx.role, "team.view");
    const s = schema.salesEntries;
    const data = await dbx.select().from(s).where(and(eq(s.organizationId, ctx.organizationId), inArray(s.establishmentId, ids), gte(s.businessDate, period.from), lte(s.businessDate, period.to))).orderBy(asc(s.businessDate), asc(s.ticketRef));
    // Colonnes du format v2 ajoutées EN FIN de ligne : l'ordre des colonnes historiques ne change pas.
    head = ["Date", "Établissement", "Ticket", "Catégorie", "HT", "Taux TVA", "TVA", "TTC", "Couverts", "Paiement", "Statut",
      "Format", "Ligne", "Heure", "Service", "Produit", "Quantité", "Serveur", "Table", "Canal", "Remise TTC", "Offert TTC"];
      rows = data.map((r) => [frDate(r.businessDate), est.get(r.establishmentId) ?? "", r.ticketRef, r.category, csvAmount(r.amountHt), `${Money.of(r.vatRate).mul(100).toFixed().replace(".", ",")} %`, csvAmount(r.vatAmount), csvAmount(r.amountTtc), r.covers, r.paymentMethod, DATA_STATUS_LABEL[r.dataStatus],
        `v${r.formatVersion}`, r.lineRef, r.soldTime ? r.soldTime.slice(0, 5) : null, r.service, r.product, r.quantity === null ? null : new D(r.quantity).toFixed().replace(".", ","),
        canTeam ? r.serverName : r.serverName ? "Non communiqué" : null, r.tableLabel, r.channel ? (SALES_CHANNEL_LABEL[r.channel as SalesChannel] ?? r.channel) : null, r.discountTtc === null ? null : csvAmount(r.discountTtc), r.compTtc === null ? null : csvAmount(r.compTtc)]);
  } else if (code === "ventes_paiements") {
    const p = schema.salesPayments;
    const data = await dbx.select().from(p).where(and(eq(p.organizationId, ctx.organizationId), inArray(p.establishmentId, ids), gte(p.businessDate, period.from), lte(p.businessDate, period.to))).orderBy(asc(p.businessDate), asc(p.ticketRef));
    head = ["Date", "Établissement", "Ticket", "Mode de paiement", "Montant", "Statut"];
      rows = data.map((r) => [frDate(r.businessDate), est.get(r.establishmentId) ?? "", r.ticketRef, r.method, csvAmount(r.amountTtc), DATA_STATUS_LABEL[r.dataStatus]]);
  } else if (code === "achats") {
    const p = schema.purchaseInvoices;
    const data = await dbx.select({ p, supplier: schema.suppliers.name }).from(p).innerJoin(schema.suppliers, eq(schema.suppliers.id, p.supplierId))
      .where(and(eq(p.organizationId, ctx.organizationId), inArray(p.establishmentId, ids), isNull(p.cancelledAt), gte(p.invoiceDate, period.from), lte(p.invoiceDate, period.to))).orderBy(asc(p.invoiceDate));
    head = ["Date", "Établissement", "Fournisseur", "Numéro", "Type", "HT", "TVA", "TTC", "Échéance", "Payée le"];
      rows = data.map(({ p: r, supplier }) => [frDate(r.invoiceDate), est.get(r.establishmentId) ?? "", supplier, r.invoiceNumber, r.kind === "credit_note" ? "Avoir" : "Facture", csvAmount(r.totalHt), csvAmount(r.totalVat), csvAmount(r.totalTtc), frDate(r.dueDate), frDate(r.paidAt)]);
  } else if (code === "banque") {
    const t = schema.bankTransactions;
    const data = await dbx.select({ t, account: schema.bankAccounts.name }).from(t).innerJoin(schema.bankAccounts, eq(schema.bankAccounts.id, t.accountId))
      .where(and(eq(t.organizationId, ctx.organizationId), inArray(t.establishmentId, ids), gte(t.bookingDate, period.from), lte(t.bookingDate, period.to))).orderBy(asc(t.bookingDate));
    head = ["Date", "Établissement", "Compte", "Libellé", "Montant", "Catégorie", "Note"];
      rows = data.map(({ t: r, account }) => [frDate(r.bookingDate), est.get(r.establishmentId) ?? "", account, r.label, csvAmount(r.amount), bankCategoryLabel(r.category), r.note]);
  } else {
    const q = schema.quotes;
    const data = await dbx.select().from(q).where(and(eq(q.organizationId, ctx.organizationId), inArray(q.establishmentId, ids), gte(q.issuedOn, period.from), lte(q.issuedOn, period.to))).orderBy(asc(q.issuedOn));
    head = ["Numéro", "Date", "Établissement", "Client", "Société", "Objet", "Date de l'événement", "Personnes", "HT", "TVA", "TTC", "Acompte", "Acompte reçu le", "Statut"];
      rows = data.map((r) => [r.number, frDate(r.issuedOn), est.get(r.establishmentId) ?? "", r.clientName, r.clientCompany, r.title, frDate(r.eventDate), r.guests, csvAmount(r.totalHt), csvAmount(r.totalVat), csvAmount(r.totalTtc), csvAmount(r.depositAmount), frDate(r.depositReceivedOn), quoteStatusLabel(r.status)]);
  }
  await writeAudit(dbx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "report.export", entityType: "report", after: { code, period, establishments: ids.length } });
  return { base, label: def.label, head, rows };
}

/* ───────── Envoi automatique ───────── */

export const scheduleSchema = z.object({
  establishmentId: z.string().uuid().optional().nullable().or(z.literal("")).transform((v) => v || null),
  frequency: z.enum(["weekly", "monthly"], { message: "Fréquence invalide" }),
  recipients: z.string().transform((v) => [...new Set(v.split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean))])
    .refine((a) => a.length >= 1 && a.length <= 10, "Entre 1 et 10 adresses")
    .refine((a) => a.every((x) => z.string().email().safeParse(x).success), "Adresse e-mail invalide"),
});

export async function listSchedules(ctx: AccessContext, dbx: DB = defaultDb) {
  assertPermission(ctx, "reports.manage");
  return dbx.select({ s: schema.reportSchedules, establishment: schema.establishments.name }).from(schema.reportSchedules)
    .leftJoin(schema.establishments, eq(schema.establishments.id, schema.reportSchedules.establishmentId))
    .where(eq(schema.reportSchedules.organizationId, ctx.organizationId)).orderBy(asc(schema.reportSchedules.createdAt));
}

export async function addSchedule(ctx: AccessContext, input: z.input<typeof scheduleSchema>, dbx: DB = defaultDb) {
  assertPermission(ctx, "reports.manage");
  const v = scheduleSchema.parse(input);
  if (v.establishmentId) { const ids = await resolveEstablishmentScope(ctx, v.establishmentId, dbx); if (!ids.length) throw new PermissionDeniedError("establishment"); }
  const [row] = await dbx.insert(schema.reportSchedules).values({ organizationId: ctx.organizationId, establishmentId: v.establishmentId, frequency: v.frequency, recipients: v.recipients, createdBy: ctx.userId }).returning();
  await writeAudit(dbx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "report.schedule", entityType: "report", entityId: row!.id, after: { frequency: v.frequency, recipients: v.recipients.length } });
  return row!;
}

export async function removeSchedule(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "reports.manage");
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ReportError("Envoi introuvable.");
  const r = await dbx.delete(schema.reportSchedules).where(and(eq(schema.reportSchedules.id, id), eq(schema.reportSchedules.organizationId, ctx.organizationId))).returning({ id: schema.reportSchedules.id });
  if (!r.length) throw new ReportError("Envoi introuvable.");
  await writeAudit(dbx, { organizationId: ctx.organizationId, userId: ctx.userId, action: "report.unschedule", entityType: "report", entityId: id });
}

/** Période due pour un envoi : la semaine écoulée (à partir du lundi) ou le mois écoulé (à partir du 1er). */
export function duePeriod(frequency: string, today: string): Period { return frequency === "weekly" ? lastWeek(today) : lastMonth(today); }

function reportMail(r: ManagementReport, link: string | null, sender: string) {
  const lines = r.sections.flatMap((s) => [`\n${s.title}`, ...s.lines.slice(0, 6).map((l) => `- ${l.label} : ${l.value}${l.previous ? ` (avant : ${l.previous})` : ""}${l.lastYear ? ` (N-1 : ${l.lastYear})` : ""}`), ...(s.table && !s.lines.length ? s.table.rows.slice(0, 5).map((row) => `- ${row.join(" : ")}`) : [])]);
  return {
    subject: `Rapport de gestion : ${r.label}`,
    text: `Bonjour,\n\nVoici l'essentiel de ${r.label} (${r.establishments.join(", ")}). Chiffres estimés à partir des données d'ALTAIR, hors comptabilité officielle.\n${lines.join("\n")}\n\nLe rapport complet (PDF) et les exports pour Excel : ${link ?? "ALTAIR › Rapports"}\n\n${sender}\n— Envoyé avec ALTAIR.`,
  };
}

/**
 * Envoie les rapports programmés dont la période est échue et pas encore envoyée (appelé toutes les heures par le planificateur).
 * Le rapport est établi avec les droits de la personne qui a programmé l'envoi (rôle et établissements autorisés,
 * relus à chaque envoi) ; si elle a quitté l'organisation, est désactivée ou n'a plus le droit de programmer, rien n'est envoyé.
 */
export async function runDueSchedules(today: string, appUrl: string | null, dbx: DB = defaultDb): Promise<{ sent: number; skipped: number }> {
  let sent = 0, skipped = 0;
  const due = await dbx.select({ s: schema.reportSchedules, disabledAt: schema.users.disabledAt, isDemo: schema.organizations.isDemo }).from(schema.reportSchedules)
    .innerJoin(schema.users, eq(schema.users.id, schema.reportSchedules.createdBy))
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.reportSchedules.organizationId))
    .where(eq(schema.reportSchedules.active, true));
  const orgs = new Set<string>();
  for (const { s, disabledAt, isDemo } of due) {
    const period = duePeriod(s.frequency, today);
    if (s.lastPeriodFrom && s.lastPeriodFrom >= period.from) continue;
    if (isDemo || disabledAt) { skipped++; continue; }
    const cfg = await activeMailConfig(s.organizationId, dbx);
    if (!cfg) { skipped++; continue; }
    try {
      // Droits réels de la personne (dont la restriction à certains établissements), jamais « tous les établissements » par défaut.
      const ctx = await loadAccessContext(s.createdBy, s.organizationId, dbx);
      if (!ctx || !hasPermission(ctx.role, "reports.manage")) { skipped++; continue; }
      const r = await managementReport(ctx, s.establishmentId ?? "all", period, today, dbx);
      const q = new URLSearchParams({ p: "perso", du: period.from, au: period.to, ...(s.establishmentId ? { e: s.establishmentId } : {}) });
      await dbx.transaction(async (tx) => {
        const claimed = await tx.update(schema.reportSchedules).set({ lastPeriodFrom: period.from, lastSentAt: new Date() })
          .where(and(eq(schema.reportSchedules.id, s.id), sql`(${schema.reportSchedules.lastPeriodFrom} IS NULL OR ${schema.reportSchedules.lastPeriodFrom} < ${period.from})`)).returning({ id: schema.reportSchedules.id });
        if (!claimed.length) return;
        for (const to of s.recipients) await enqueueMail(tx, s.organizationId, { kind: "rapport", to, ...reportMail(r, (cfg.appUrl || appUrl) ? `${cfg.appUrl || appUrl}/rapports?${q}` : null, cfg.senderName) }, cfg);
        await writeAudit(tx, { organizationId: s.organizationId, userId: null, action: "report.sent", entityType: "report", entityId: s.id, after: { period, recipients: s.recipients.length } });
        sent++; orgs.add(s.organizationId);
      });
    } catch (e) {
      skipped++;
      console.error("[rapports] envoi programmé", s.id, e);
    }
  }
  for (const o of orgs) await deliverOutbox(o, dbx);
  return { sent, skipped };
}
