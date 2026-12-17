/**
 * Rapport journalier de fermeture (v0.89) : une journée, un établissement, assemblé à partir des modules existants
 * (ventes importées, stocks, HACCP, tâches, pointage, masse salariale estimée, avis, documents, brouillons d'automatisation).
 *
 * - Aucun chiffre recalculé à part : chaque valeur vient du moteur du module (Figure) ; les comparaisons (J-1, même jour N-1,
 *   même date N-1) rappellent les mêmes constructeurs de section sur l'autre jour (FIN-CLOSE-001).
 * - Une donnée absente reste « Donnée manquante » avec son motif, jamais 0 ; une estimation n'est jamais présentée comme un
 *   résultat comptable (Pennylane) ; les ventes viennent uniquement des imports de fichiers : Cashpad n'est jamais appelé.
 * - Droits : entrée « dashboard.view » + établissement accessible ; chaque section n'apparaît qu'avec le droit du module ;
 *   les montants en euros exigent « finance.view » (ADR-099).
 * - Lecture seule : aucun journal d'audit à la lecture (comme le rapport de gestion) ; l'envoi programmé est audité.
 */
import { and, eq, gt, lte, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, hasPermission, type AccessContext, type Permission } from "@/lib/auth/permissions";
import { Money, formatQuantity, type Figure, type OperatingResult, type SalesMetrics } from "@/lib/finance";
import { renderPdf, type Block } from "@/lib/documents/pdf";
import { docCategoryLabel, dueLabel, noticeLabel } from "@/lib/business-docs/rules";
import { sourceLabel } from "@/lib/reputation/rules";
import { LATE_TOLERANCE_MINUTES, fmtMinutes, parisHHMM } from "@/lib/team/clock";
import { ReportError } from "@/lib/reports/errors";
import { monthOf } from "@/lib/reports/period";
import {
  ESTIMATE_DISCLAIMER,
  MISSING,
  closingDays,
  closingLabel,
  closingLine,
  closingValue,
  countFigure,
  dailyTarget,
  dayInProgress,
  dayPeriod,
  eurFigure,
  frDay,
  lineCells,
  mailLine,
  minutesFigure,
  missingFigure,
  provisional,
  ratingFigure,
  ratioTarget,
  rekey,
  sectionColumns,
  withMissingReason,
  ClosingDayError,
  type ClosingDays,
  type ClosingLine,
  type ClosingSection,
  type ClosingTable,
  type ColumnKey,
  type CompareKey,
  type FigureOpts,
} from "@/lib/reports/closing";
import { todayParis } from "@/lib/web/scope";
import { getOperatingResult, getSalesMetrics } from "@/lib/services/steering/reporting";
import { LOSS_REASONS, listLosses, stockLevels } from "@/lib/services/purchasing/products";
import { theoreticalGap, validatedInventories } from "@/lib/services/purchasing/theoretical-stock";
import { receptionGaps } from "@/lib/services/purchasing/orders";
import { listReadings, listReceptionControls, todayRound } from "@/lib/services/haccp/haccp";
import {
  cleaningDueOn,
  listChecklistRuns,
  listChecklistTemplates,
  listOilChecks,
} from "@/lib/services/haccp/haccp-routines";
import { dayTasks } from "@/lib/services/steering/tasks";
import { cashDay } from "@/lib/services/finance/cash-counts";
import { closingTillTotal } from "@/lib/services/team/waiter-closings";
import { listIncidents } from "@/lib/services/haccp/incidents";
import { listLogbook } from "@/lib/services/compliance/logbook";
import { incidentKindLabel, incidentSeverityLabel, logbookCategoryLabel } from "@/lib/ops/service";
import { dayBoard } from "@/lib/services/team/clock";
import { dueDocuments } from "@/lib/services/finance/business-docs";
import { draftKindsFor, pendingDraftsByKind } from "@/lib/services/steering/automation-drafts";
import { getOrganization } from "@/lib/services/account/structure";
import { requireEstablishment } from "@/lib/services/core/scope";

export { ReportError };

const NO_SALES =
  "Aucune vente importée pour cette journée : Cashpad n'est pas connecté, importez le fichier de caisse (Ventes).";
const PAST_CONFIG =
  "Jours passés (y compris les comparaisons J-1 et N-1) : attendus selon la configuration actuelle (équipements, postes, listes de contrôle, hors éléments créés après le jour) : elle n'est pas historisée (K-145).";
/** Jour civil de Paris d'un horodatage (création d'un équipement, d'une liste de contrôle). */
const parisDayOf = (t: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(t);

/** Ancre horaire d'un jour civil de Paris (midi UTC : toujours le même jour à Paris, été comme hiver). */
const anchor = (day: string) => new Date(`${day}T12:00:00Z`);

type Built = { figures: Figure[]; tables: ClosingTable[]; notes: string[] };
type SectionDef = {
  code: string;
  title: string;
  permission: boolean;
  /** Comparaisons pertinentes : même date N-1 seulement pour les ventes (FIN-CLOSE-001). */
  compare: CompareKey[];
  build: (day: string, main: boolean) => Promise<Built>;
  targets?: () => Promise<Record<string, Figure>>;
};

const FLASH_FIGURES: Readonly<Record<string, readonly string[]>> = {
  ventes: ["sales.revenue_ttc", "sales.covers", "sales.average_cover", "sales.average_ticket", "sales.comps_ttc"],
  stocks: ["stock.losses"],
  haccp: [
    "haccp.readings_done",
    "haccp.readings_expected",
    "haccp.cleaning_missed",
    "haccp.checklists_missed",
    "haccp.non_conformities",
  ],
  taches: ["tasks.planned", "tasks.done", "tasks.late"],
  service: ["service.incidents", "service.cash_counted", "service.cash_counts", "service.cash_gap"],
  pointage: ["clock.late", "clock.no_clock", "clock.open"],
  masse_salariale: ["labour.payroll_loaded", "labour.labor_cost"],
};

/** Rapport de fermeture d'un établissement pour une journée (AAAA-MM-JJ de Paris). */
export function closingReport(
  ctx: AccessContext,
  establishmentId: string,
  day: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  return buildClosingReport(ctx, establishmentId, day, now, dbx, "report");
}

/** Prévisualisation du Flash à partir des agrégats autorisés de la journée, sans historique ni données individuelles. */
export async function closingFlashPreview(
  ctx: AccessContext,
  establishmentId: string,
  day: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
) {
  const { establishment, label, inProgress, isDemo, sections } = await buildClosingReport(
    ctx,
    establishmentId,
    day,
    now,
    dbx,
    "flash",
  );
  return {
    establishment,
    label,
    inProgress,
    isDemo,
    sections: sections
      .filter((section) => section.lines.length > 0)
      .map(({ code, title, lines }) => ({ code, title, figures: lines.map((line) => line.figure) })),
  };
}

async function buildClosingReport(
  ctx: AccessContext,
  establishmentId: string,
  day: string,
  now: Date,
  dbx: DB,
  view: "report" | "flash",
) {
  assertPermission(ctx, "dashboard.view");
  const est = await requireEstablishment(ctx, establishmentId, dbx);
  const today = todayParis(now);
  let days: ClosingDays, inProgress: boolean;
  try {
    days = closingDays(day);
    inProgress = dayInProgress(day, today);
  } catch (e) {
    if (e instanceof ClosingDayError) throw new ReportError(e.message);
    throw e;
  }
  const org = await getOrganization(ctx, dbx);
  const isDemo = org?.isDemo ?? false;
  const can = (p: Permission) => hasPermission(ctx, p);
  const finance = can("finance.view");
  const opts = (d: string, o: Omit<FigureOpts, "period" | "isDemo">): FigureOpts => ({
    ...o,
    period: dayPeriod(d),
    isDemo,
  });

  // Une seule lecture par jour du résultat estimé (ventes + masse salariale) et des indicateurs de ventes.
  const memo = <T>(f: (d: string) => Promise<T>) => {
    const m = new Map<string, Promise<T>>();
    return (d: string) => {
      if (!m.has(d)) m.set(d, f(d));
      return m.get(d)!;
    };
  };
  const opResult = memo((d) => getOperatingResult(ctx, [establishmentId], dayPeriod(d), dbx));
  const metrics = memo((d) => getSalesMetrics(ctx, [establishmentId], dayPeriod(d), dbx));
  const budget = memo(async (d) => {
    const t = schema.monthlyBudgets;
    const [b] = await dbx
      .select()
      .from(t)
      .where(
        and(
          eq(t.organizationId, ctx.organizationId),
          eq(t.establishmentId, establishmentId),
          eq(t.month, monthOf(d).from),
        ),
      );
    return b ?? null;
  });

  const defs: SectionDef[] = [
    {
      code: "ventes",
      title: "Ventes de la journée",
      permission: finance && can("sales.view"),
      compare: ["j1", "weekdayN1", "dateN1"],
      build: (d, main) => salesSection(d, main, opResult, metrics),
      targets: async () => {
        const b = await budget(day);
        return {
          "sales.revenue_ht": dailyTarget(
            "target.revenue_ht",
            "Objectif CA HT",
            b?.revenueHt ?? null,
            day,
            "EUR",
            isDemo,
          ),
          "sales.covers": dailyTarget("target.covers", "Objectif couverts", b?.covers ?? null, day, "count", isDemo),
        };
      },
    },
    {
      code: "stocks",
      title: "Stocks : signaux du jour",
      permission: can("stock.view"),
      compare: ["j1"],
      build: (d, main) => stockSection(ctx, establishmentId, d, main, finance, can("purchases.view"), opts, dbx),
    },
    {
      code: "haccp",
      title: "HACCP",
      permission: can("haccp.view"),
      compare: ["j1", "weekdayN1"],
      build: (d, main) => haccpSection(ctx, establishmentId, d, main, d < today, opts, dbx),
    },
    {
      code: "taches",
      title: "Tâches",
      permission: can("tasks.view"),
      compare: ["j1", "weekdayN1"],
      build: (d, main) => tasksSection(ctx, establishmentId, d, main, now, opts, dbx),
    },
    {
      code: "service",
      title: "Service : caisse et registres",
      permission: can("tasks.view"),
      compare: ["j1"],
      build: (d, main) => serviceSection(ctx, establishmentId, d, main, now, opts, dbx),
    },
    {
      code: "pointage",
      title: "Pointage et présence",
      permission: can("clock.view"),
      compare: ["j1", "weekdayN1"],
      build: (d, main) => clockSection(ctx, establishmentId, d, main, d < today, now, opts, dbx),
    },
    {
      code: "masse_salariale",
      title: "Masse salariale estimée",
      permission: finance,
      compare: ["j1", "weekdayN1"],
      build: async (d) => {
        const r = await opResult(d);
        return {
          figures: [rekey(r.payrollLoaded, "labour.payroll_loaded"), rekey(r.laborCostRatio, "labour.labor_cost")],
          tables: [],
          notes: [
            "Estimation de gestion à partir du planning, de la pointeuse et des contrats : elle ne remplace ni les bulletins de paie ni la comptabilité (Pennylane). Aucun montant par salarié n'est affiché.",
          ],
        };
      },
      targets: async () => {
        const b = await budget(day);
        return {
          "labour.labor_cost": ratioTarget(
            "target.labor_cost",
            "Objectif coût du personnel",
            b?.laborCostPct ?? null,
            day,
            isDemo,
          ),
        };
      },
    },
    {
      code: "avis",
      title: "Avis clients",
      permission: can("reviews.view"),
      compare: ["j1"],
      build: (d, main) => reviewsSection(ctx, establishmentId, d, main, opts, dbx),
    },
    {
      code: "documents",
      title: "Documents : échéances",
      permission: can("documents.view"),
      compare: [],
      build: (d) => documentsSection(ctx, establishmentId, d, opts, dbx),
    },
    {
      code: "brouillons",
      title: "Brouillons d'automatisation à valider",
      permission: draftKindsFor(ctx).length > 0,
      compare: [],
      build: async (d) => {
        const kinds = await pendingDraftsByKind(ctx, establishmentId, dbx);
        return {
          figures: kinds.map((k) =>
            countFigure(
              `drafts.${k.kind}`,
              k.label,
              k.count,
              opts(d, {
                formula: "Brouillons « à valider » de l'établissement",
                sources: ["Automatisations › Brouillons"],
              }),
            ),
          ),
          tables: [],
          notes: [
            "État au moment de la génération du rapport (non historisé, K-147). À valider dans Automatisations › Brouillons.",
          ],
        };
      },
    },
  ];

  const detailed = view === "report";
  const visible = defs.filter((s) => s.permission && (detailed || Object.hasOwn(FLASH_FIGURES, s.code)));
  const hiddenSections = defs.filter((s) => !s.permission).map((s) => s.title);
  if (!visible.length) throw new ReportError("Votre rôle ne donne accès à aucune donnée du rapport de fermeture.");

  const sections: ClosingSection[] = await Promise.all(
    visible.map(async (s): Promise<ClosingSection> => {
      const comparisons = detailed ? s.compare : [];
      const targetsForDay = (detailed ? s.targets?.() : undefined) ?? Promise.resolve<Record<string, Figure>>({});
      const [main, targets, ...cmp] = await Promise.all([
        s.build(day, detailed),
        targetsForDay,
        ...comparisons.map((k) => s.build(days[k], false)),
      ]);
      const pick = (i: number, key: string) => cmp[i]?.figures.find((f) => f.key === key);
      const selected = detailed ? main.figures : main.figures.filter((f) => FLASH_FIGURES[s.code]?.includes(f.key));
      const lines: ClosingLine[] = selected.map((f) => {
        const c: Partial<Record<ColumnKey, Figure>> = {};
        comparisons.forEach((k, i) => {
          const x = pick(i, f.key);
          if (x) c[k] = x;
        });
        if (targets[f.key]) c.target = targets[f.key];
        return closingLine(inProgress ? provisional(f) : f, c);
      });
      return { code: s.code, title: s.title, lines, tables: main.tables, notes: main.notes };
    }),
  );

  return {
    day,
    days,
    inProgress,
    today,
    establishment: { id: est.id, name: est.name },
    label: closingLabel(day),
    sections,
    hiddenSections,
    generatedAt: now,
    isDemo,
  };
}

export type ClosingReport = Awaited<ReturnType<typeof closingReport>>;

/* ───────── Sections ───────── */

async function salesSection(
  d: string,
  main: boolean,
  opResult: (d: string) => Promise<OperatingResult>,
  metrics: (d: string) => Promise<SalesMetrics>,
): Promise<Built> {
  const [r, m] = await Promise.all([opResult(d), metrics(d)]);
  const none = r.revenueHt.value === null;
  const fix = (f: Figure, key: string, label?: string) => {
    const x = rekey(f, key, label);
    return none ? withMissingReason(x, NO_SALES) : x;
  };
  const figures = [
    fix(r.revenueHt, "sales.revenue_ht"),
    fix(r.revenueTtc, "sales.revenue_ttc"),
    fix(r.covers, "sales.covers"),
    fix(r.averageTicketTtc, "sales.average_cover", "Panier moyen TTC par couvert"),
    fix(m.tickets, "sales.tickets"),
    fix(m.averageTicketTtc, "sales.average_ticket", "Ticket moyen TTC (par ticket)"),
    fix(m.discountsTtc, "sales.discounts_ttc"),
    fix(m.compsTtc, "sales.comps_ttc"),
  ];
  if (!main) return { figures, tables: [], notes: [] };
  const tables: ClosingTable[] = [];
  const notes = [
    ESTIMATE_DISCLAIMER,
    "Le résultat du jour n'est pas calculé : les charges mensuelles proratisées à la journée seraient trompeuses (FIN-CLOSE-003).",
  ];
  const reason = (k: string) => m.unavailable.find((u) => u.key === k)?.reason;
  if (!none) {
    tables.push({
      title: "Ventes par service",
      columns: ["Service", "CA HT", "Part"],
      rows: m.byService.rows.map((x) => [x.label, closingValue(x.ht), closingValue(x.sharePct)]),
      empty: reason("service") ?? "Service non renseigné dans les ventes importées.",
    });
    tables.push({
      title: "Modes de paiement",
      columns: ["Mode", "TTC", "Part"],
      rows: m.paymentSplit.map((x) => [x.method, closingValue(x.ttc), closingValue(x.sharePct)]),
      empty: m.paymentCoverage.warnings[0] ?? "Mode de paiement non renseigné dans les ventes importées.",
    });
    if (m.paymentSingleMethodLimit)
      notes.push(
        "Une partie des ventes est au format v1 : un ticket payé avec plusieurs moyens n'y est pas représentable.",
      );
    if (m.byService.coverage.value !== null && m.byService.coverage.value !== "100.00")
      notes.push(`Service renseigné sur ${closingValue(m.byService.coverage)} du CA HT.`);
  } else {
    notes.push(NO_SALES);
  }
  return { figures, tables, notes };
}

async function stockSection(
  ctx: AccessContext,
  est: string,
  d: string,
  main: boolean,
  finance: boolean,
  purchases: boolean,
  opts: (d: string, o: Omit<FigureOpts, "period" | "isDemo">) => FigureOpts,
  dbx: DB,
): Promise<Built> {
  const losses = await listLosses(ctx, [est], dayPeriod(d), dbx);
  const active = losses.rows.filter((r) => !r.loss.cancelledAt);
  const lossSources = ["Pertes déclarées (Stocks › Pertes)"];
  const figures: Figure[] = [
    countFigure(
      "stock.losses",
      "Pertes déclarées",
      active.length,
      opts(d, {
        formula: "Nombre de pertes non annulées datées du jour",
        sources: lossSources,
        warnings: active.length ? [] : ["Aucune perte déclarée ce jour (une perte non déclarée n'apparaît pas)."],
      }),
    ),
  ];
  if (finance) {
    const valued = active.length - losses.unvalued;
    figures.push(
      eurFigure(
        "stock.losses_value",
        "Valeur des pertes",
        !active.length ? Money.zero() : valued ? losses.total : null,
        opts(d, {
          status: "estimated",
          reliability: "medium",
          formula: "Σ quantité × coût unitaire figé à la saisie de la perte",
          sources: lossSources,
          missingReason: "Pertes sans coût unitaire : valeur inconnue.",
          warnings: losses.unvalued ? [`${losses.unvalued} perte(s) sans coût unitaire, exclue(s) du total.`] : [],
        }),
      ),
    );
  }
  if (!main) return { figures, tables: [], notes: [] };
  const tables: ClosingTable[] = [],
    notes: string[] = [];

  // Produits sous le minimum (stock en continu à la date, FIN-STOCK-002).
  const levels = await stockLevels(ctx, est, { asOf: d }, dbx);
  const withMin = levels.filter((r) => r.minStock !== null);
  const unknown = withMin.filter((r) => r.status === "inconnu");
  const low = withMin.filter((r) => r.status === "rupture" || r.status === "sous_minimum");
  const lowOpts = opts(d, {
    status: "estimated",
    reliability: unknown.length ? "low" : "medium",
    formula: "Produits dont le stock en continu à la date est sous le minimum réglé (ou nul)",
    sources: ["Stock en continu : dernier inventaire validé + achats + transferts − pertes (Stocks)"],
    warnings: unknown.length
      ? [`${unknown.length} produit(s) au stock inconnu (aucun inventaire validé) : non comptés.`]
      : [],
  });
  figures.unshift(
    !withMin.length
      ? missingFigure(
          "stock.low",
          "Produits sous le minimum ou en rupture",
          "count",
          "Aucun stock minimum réglé (Stocks › Produits).",
          lowOpts,
        )
      : unknown.length === withMin.length
        ? missingFigure(
            "stock.low",
            "Produits sous le minimum ou en rupture",
            "count",
            "Stock inconnu : aucun inventaire validé.",
            lowOpts,
          )
        : countFigure("stock.low", "Produits sous le minimum ou en rupture", low.length, lowOpts),
  );
  if (low.length)
    tables.push({
      title: "Sous le minimum",
      columns: ["Produit", "Stock", "Minimum"],
      rows: low
        .slice(0, 10)
        .map((r) => [
          r.item.name,
          r.quantity === null ? MISSING : `${formatQuantity(r.quantity)} ${r.item.unit}`,
          `${formatQuantity(r.minStock!)} ${r.item.unit}`,
        ]),
    });
  if (low.length > 10) notes.push(`${low.length - 10} autre(s) produit(s) sous le minimum : voir Stocks.`);
  if (active.length)
    tables.push({
      title: "Pertes par motif",
      columns: ["Motif", "Nombre"],
      rows: LOSS_REASONS.map((r) => [r.label, String(active.filter((a) => a.loss.reason === r.code).length)]).filter(
        (r) => r[1] !== "0",
      ),
    });

  // Écart inexpliqué : seulement entre deux inventaires validés, le second compté ce jour.
  const invs = await validatedInventories(ctx, est, dbx);
  const closing = invs.find((i) => i.countDate === d),
    opening = invs.find((i) => i.countDate < d);
  const gapLabel = finance
    ? "Écart inexpliqué (inventaire du jour)"
    : "Produits avec écart inexpliqué (inventaire du jour)";
  const gapOpts = opts(d, {
    status: "estimated",
    reliability: "medium",
    formula: "Σ (consommation réelle − pertes − consommation théorique), entre l'inventaire précédent et celui du jour",
    sources: ["Inventaires validés", "Ventes × fiches techniques", "Pertes déclarées"],
  });
  if (!closing || !opening) {
    figures.push(
      missingFigure(
        "stock.gap",
        gapLabel,
        finance ? "EUR" : "count",
        "Aucun inventaire validé ce jour : l'écart se calcule entre deux inventaires (Stocks › Écarts).",
        gapOpts,
      ),
    );
  } else {
    try {
      const g = await theoreticalGap(ctx, opening.id, closing.id, dbx);
      if (finance) figures.push(rekey(g.figures.unexplained, "stock.gap", gapLabel));
      else {
        const measured = g.rows.filter((r) => r.covered && r.unexplained !== null);
        figures.push(
          g.figures.unexplained.value === null
            ? missingFigure(
                "stock.gap",
                gapLabel,
                "count",
                g.figures.unexplained.warnings[0] ?? "Écart non mesurable.",
                gapOpts,
              )
            : countFigure("stock.gap", gapLabel, measured.filter((r) => !r.unexplained!.isZero()).length, gapOpts),
        );
      }
    } catch (e) {
      figures.push(
        missingFigure(
          "stock.gap",
          gapLabel,
          finance ? "EUR" : "count",
          e instanceof Error ? e.message : "Écart non calculable.",
          gapOpts,
        ),
      );
    }
  }
  if (purchases) {
    const gaps = (await receptionGaps(ctx, [est], d, dbx)).filter((g) => g.order.receivedDate === d);
    figures.push(
      countFigure(
        "stock.reception_gaps",
        "Réceptions du jour avec écart (sans demande d'avoir)",
        gaps.length,
        opts(d, {
          formula: "Commandes reçues ce jour avec au moins une ligne hors tolérance et aucune demande d'avoir",
          sources: ["Achats › Commandes reçues"],
        }),
      ),
    );
    if (gaps.length)
      tables.push({
        title: "Écarts de réception",
        columns: ["Fournisseur", "Lignes en écart"],
        rows: gaps.slice(0, 10).map((g) => [g.supplierName, String(g.lines.length)]),
      });
  }
  return { figures, tables, notes };
}

async function haccpSection(
  ctx: AccessContext,
  est: string,
  d: string,
  main: boolean,
  past: boolean,
  opts: (d: string, o: Omit<FigureOpts, "period" | "isDemo">) => FigureOpts,
  dbx: DB,
): Promise<Built> {
  const at = anchor(d),
    period = dayPeriod(d);
  const [roundAll, cleaning, templatesAll, readingsNc, receptions, runs, oils] = await Promise.all([
    todayRound(ctx, est, at, dbx),
    cleaningDueOn(ctx, est, d, dbx),
    listChecklistTemplates(ctx, est, { now: at }, dbx),
    listReadings(ctx, [est], period, { nonConformOnly: true }, dbx),
    listReceptionControls(ctx, [est], period, dbx),
    listChecklistRuns(ctx, [est], period, dbx),
    listOilChecks(ctx, [est], period, dbx),
  ]);
  // Équipements et listes de contrôle créés après le jour exclus des attendus (comme les postes de nettoyage, cleaningDueOn) ;
  // le reste (archivages, fréquences, suivi en température) suit la configuration actuelle (K-145) : fiabilité moyenne.
  const round = roundAll.filter((r) => parisDayOf(r.equipment.createdAt) <= d);
  const templates = templatesAll.filter((t) => parisDayOf(t.template.createdAt) <= d);
  const cfgWarn = past ? [PAST_CONFIG] : [];
  const cfgRel = past ? ("medium" as const) : undefined;
  const src = ["Registres HACCP d'ALTAIR (relevés, nettoyage, listes de contrôle, huiles, réceptions)"];
  const expected = round.reduce((t, r) => t + r.expected, 0),
    done = round.reduce((t, r) => t + r.todayCount, 0);
  const missingEq = round.filter((r) => r.todayCount < r.expected);
  const roundOpts = opts(d, {
    formula: "Relevés non annulés du jour / relevés par jour attendus des équipements suivis",
    sources: src,
    warnings: cfgWarn,
    reliability: cfgRel,
    missingReason: "Aucun équipement suivi en température.",
  });
  const dueTasks = cleaning.filter((c) => c.due);
  const cleanOpts = opts(d, {
    formula: "Postes dus ce jour (fréquence et dernier passage avant ce jour) non nettoyés ce jour",
    sources: src,
    warnings: cfgWarn,
    reliability: cfgRel,
    missingReason: "Aucun plan de nettoyage.",
  });
  const notDone = templates.filter((t) => Number(t.doneToday) === 0);
  const nc = [
    ...readingsNc
      .filter((r) => !r.reading.cancelledAt)
      .map((r) => ({
        at: r.reading.readAt,
        type: "Température",
        detail: `${r.equipmentName} : ${r.reading.temperature.replace(".", ",")} °C`,
      })),
    ...receptions
      .filter((r) => !r.control.cancelledAt && !r.control.conform)
      .map((r) => ({
        at: r.control.receivedAt,
        type: "Réception",
        detail: `${r.control.supplierName} : ${r.nonConformLines} ligne(s) non conforme(s)`,
      })),
    ...runs
      .filter((r) => !r.run.cancelledAt && r.run.noCount > 0)
      .map((r) => ({
        at: r.run.doneAt,
        type: "Liste de contrôle",
        detail: `${r.run.templateName} : ${r.run.noCount} point(s) non conforme(s)`,
      })),
    ...oils
      .filter((o) => !o.check.cancelledAt && !o.check.conform)
      .map((o) => ({ at: o.check.checkedAt, type: "Huile de friture", detail: o.fryer })),
  ].sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
  const figures = [
    countFigure("haccp.readings_done", "Relevés de température faits", round.length ? done : null, roundOpts),
    countFigure(
      "haccp.readings_expected",
      "Relevés de température attendus",
      round.length ? expected : null,
      roundOpts,
    ),
    countFigure(
      "haccp.readings_missing",
      "Équipements avec relevé manquant",
      round.length ? missingEq.length : null,
      roundOpts,
    ),
    countFigure("haccp.cleaning_due", "Postes de nettoyage dus", cleaning.length ? dueTasks.length : null, cleanOpts),
    countFigure(
      "haccp.cleaning_missed",
      "Postes dus non nettoyés",
      cleaning.length ? dueTasks.filter((c) => c.doneOn === 0).length : null,
      cleanOpts,
    ),
    countFigure(
      "haccp.checklists_missed",
      "Listes de contrôle non faites",
      templates.length ? notDone.length : null,
      opts(d, {
        formula: "Listes de contrôle actives sans passage non annulé ce jour",
        sources: src,
        warnings: cfgWarn,
        reliability: cfgRel,
        missingReason: "Aucune liste de contrôle configurée.",
      }),
    ),
    countFigure(
      "haccp.non_conformities",
      "Non-conformités du jour",
      nc.length,
      opts(d, {
        formula: "Relevés, réceptions, listes de contrôle et huiles non conformes du jour (annulations exclues)",
        sources: src,
      }),
    ),
  ];
  if (!main) return { figures, tables: [], notes: [] };
  const tables: ClosingTable[] = [];
  if (missingEq.length)
    tables.push({
      title: "Relevés manquants",
      columns: ["Équipement", "Faits", "Attendus"],
      rows: missingEq.map((r) => [r.equipment.name, String(r.todayCount), String(r.expected)]),
    });
  const missed = dueTasks.filter((c) => c.doneOn === 0);
  if (missed.length)
    tables.push({
      title: "Nettoyages non faits",
      columns: ["Poste", "Zone"],
      rows: missed.slice(0, 15).map((c) => [c.task.name, c.zone]),
    });
  if (notDone.length)
    tables.push({
      title: "Listes de contrôle non faites",
      columns: ["Liste de contrôle"],
      rows: notDone.map((t) => [t.template.name]),
    });
  if (nc.length)
    tables.push({
      title: "Non-conformités",
      columns: ["Heure", "Type", "Détail"],
      rows: nc.slice(0, 20).map((x) => [parisHHMM(new Date(x.at)), x.type, x.detail]),
    });
  // Les comparaisons (J-1, même jour N-1) portent toujours sur des jours passés : la réserve s'affiche même pour aujourd'hui.
  return { figures, tables, notes: [PAST_CONFIG] };
}

async function tasksSection(
  ctx: AccessContext,
  est: string,
  d: string,
  main: boolean,
  now: Date,
  opts: (d: string, o: Omit<FigureOpts, "period" | "isDemo">) => FigureOpts,
  dbx: DB,
): Promise<Built> {
  const t = await dayTasks(ctx, est, now, d, dbx);
  const any = t.tasks.length > 0;
  const o = opts(d, {
    formula: "Tâches prévues ce jour (récurrence actuelle) et coches non annulées",
    sources: ["Tâches (module Opérations)"],
    missingReason: "Aucune tâche prévue ce jour.",
  });
  const figures = [
    countFigure("tasks.planned", "Tâches prévues", any ? t.tasks.length : null, o),
    countFigure("tasks.done", "Tâches faites", any ? t.done : null, o),
    countFigure("tasks.late", "Tâches en retard ou non faites", any ? t.late : null, o),
  ];
  if (!main) return { figures, tables: [], notes: [] };
  const late = t.tasks.filter((x) => x.late);
  return {
    figures,
    tables: late.length
      ? [
          {
            title: "Tâches en retard",
            columns: ["Tâche", "Heure limite", "Assignée à"],
            rows: late
              .slice(0, 10)
              .map((x) => [x.task.title, x.task.dueTime ? x.task.dueTime.slice(0, 5) : "", x.assignee ?? ""]),
          },
        ]
      : [],
    notes: [],
  };
}

/**
 * Service du jour (v0.127) : photos de preuve,
 * comptage de caisse (montants avec finance.view seulement), incidents et cahier de liaison du jour.
 */
async function serviceSection(
  ctx: AccessContext,
  est: string,
  d: string,
  main: boolean,
  now: Date,
  opts: (d: string, o: Omit<FigureOpts, "period" | "isDemo">) => FigureOpts,
  dbx: DB,
): Promise<Built> {
  const can = (p: Permission) => hasPermission(ctx, p);
  const figures: Figure[] = [],
    tables: ClosingTable[] = [],
    notes: string[] = [];
  const period = dayPeriod(d);
  let photos = 0;
  if (can("haccp.view")) {
    const r = schema.checklistRuns,
      tpl = schema.checklistTemplates;
    const [p] = await dbx
      .select({ n: sql<number>`coalesce(sum(${r.photoCount}), 0)::int` })
      .from(r)
      .innerJoin(tpl, eq(tpl.id, r.templateId))
      .where(
        and(
          eq(tpl.organizationId, ctx.organizationId),
          eq(tpl.establishmentId, est),
          sql`${r.cancelledAt} IS NULL AND (${r.doneAt} AT TIME ZONE 'Europe/Paris')::date = ${d}::date`,
        ),
      );
    photos += Number(p!.n);
  }
  if (can("tasks.view")) {
    const tc = schema.taskCompletions;
    const [n] = await dbx
      .select({ n: sql<number>`count(*)::int` })
      .from(tc)
      .where(
        and(
          eq(tc.organizationId, ctx.organizationId),
          eq(tc.establishmentId, est),
          eq(tc.occurrence, d),
          sql`${tc.cancelledAt} IS NULL AND ${tc.photo} IS NOT NULL`,
        ),
      );
    photos += Number(n!.n);
  }
  if (can("maintenance.view")) {
    const inc = await listIncidents(ctx, est, { from: d, to: d }, dbx);
    photos += inc.filter((i) => i.hasPhoto).length;
    figures.push(
      countFigure(
        "service.incidents",
        "Incidents du jour",
        inc.length,
        opts(d, {
          formula: "Incidents survenus ce jour (registre des incidents)",
          sources: ["Registre des incidents (Service du jour)"],
          warnings: inc.length ? [] : ["Aucun incident enregistré (un incident non signalé n'apparaît pas)."],
        }),
      ),
    );
    if (main && inc.length)
      tables.push({
        title: "Incidents",
        columns: ["Heure", "Type", "Gravité", "Incident", "État"],
        rows: inc
          .slice(0, 15)
          .map((i) => [
            parisHHMM(new Date(i.occurredAt)),
            incidentKindLabel(i.kind),
            incidentSeverityLabel(i.severity),
            i.title,
            i.status === "ouvert" ? "Ouvert" : "Clos",
          ]),
      });
  }
  if (can("logbook.use")) {
    const lb = await listLogbook(ctx, est, period, dbx);
    photos += lb.filter((x) => x.hasPhoto).length;
    figures.push(
      countFigure(
        "service.logbook",
        "Messages du cahier de liaison",
        lb.length,
        opts(d, {
          formula: "Messages écrits ce jour dans le cahier de liaison",
          sources: ["Cahier de liaison (Service du jour)"],
        }),
      ),
    );
    const open = lb.filter((x) => x.category === "a_traiter" && !x.doneAt);
    if (main && lb.length)
      tables.push({
        title: "Cahier de liaison",
        columns: ["Heure", "Auteur", "Type", "Message"],
        rows: lb
          .slice(0, 12)
          .reverse()
          .map((x) => [
            parisHHMM(new Date(x.createdAt)),
            x.author,
            logbookCategoryLabel(x.category) +
              (x.category === "a_traiter" ? (x.doneAt ? " (traité)" : " (à traiter)") : ""),
            x.body.length > 140 ? `${x.body.slice(0, 139)}…` : x.body,
          ]),
      });
    if (main && open.length)
      notes.push(`${open.length} message(s) « à traiter » encore ouvert(s) pour le service suivant.`);
  }
  if (can("cash.count")) {
    const cc = schema.cashCounts;
    const [n] = await dbx
      .select({ n: sql<number>`count(*)::int` })
      .from(cc)
      .where(
        and(
          eq(cc.organizationId, ctx.organizationId),
          eq(cc.establishmentId, est),
          eq(cc.businessDay, d),
          sql`${cc.cancelledAt} IS NULL AND ${cc.photo} IS NOT NULL`,
          can("finance.view") ? undefined : eq(cc.countedBy, ctx.userId),
        ),
      );
    const cw = schema.cashWithdrawals;
    const [w] = await dbx
      .select({ n: sql<number>`count(*)::int` })
      .from(cw)
      .where(
        and(
          eq(cw.organizationId, ctx.organizationId),
          eq(cw.establishmentId, est),
          eq(cw.businessDay, d),
          sql`${cw.cancelledAt} IS NULL AND ${cw.photo} IS NOT NULL`,
        ),
      );
    photos += Number(n!.n) + Number(w!.n);
  }
  figures.push(
    countFigure(
      "service.photos",
      "Photos de preuve",
      photos,
      opts(d, {
        formula:
          "Photos jointes ce jour aux listes de contrôle, tâches, incidents, messages et comptages de caisse que votre rôle peut voir",
        sources: ["Service du jour"],
      }),
    ),
  );
  if (can("finance.view") && can("cash.count") && can("sales.view")) {
    const c = await cashDay(ctx, est, d, dbx);
    if (can("team.view")) {
      const t = await closingTillTotal(ctx, est, d, dbx);
      figures.push(
        eurFigure(
          "service.till_total",
          "Total clôture caisse (tous les serveurs)",
          t.total,
          opts(d, {
            status: "real_unvalidated",
            reliability: t.missing ? "medium" : "high",
            formula:
              "Σ caisses des serveurs (groupe + CB + espèces + autres) : ventes importées rangées par serveur et mode de paiement, ou saisie de secours",
            sources: ["Ventes importées (caisse officielle)", "Clôture des caisses serveurs (Service du jour)"],
            warnings: t.missing ? [`${t.missing} serveur(s) sans caisse connue, non comptés.`] : [],
            missingReason: "Aucune vente importée ni caisse saisie ce jour (Service › Caisse).",
          }),
        ),
      );
    }
    const src = ["Comptage de caisse (Service du jour)"];
    const missing = "Aucun comptage de caisse de fermeture ce jour (Service › Caisse).";
    figures.push(
      eurFigure(
        "service.cash_counted",
        "Caisse comptée (fermeture)",
        c.closing ? c.closing.countedTotal : null,
        opts(d, {
          status: "real_unvalidated",
          reliability: "high",
          formula: "Σ billets et pièces × valeur, dernier comptage de fermeture non annulé",
          sources: src,
          missingReason: missing,
        }),
      ),
    );
    const estOpts = (formula: string) =>
      opts(d, {
        status: "estimated",
        reliability: "medium",
        formula,
        sources: [...src, "Ventes importées (modes de paiement espèces)"],
        warnings: c.warnings,
        missingReason: c.closing ? (c.warnings[0] ?? "Attendu inconnu.") : missing,
      });
    figures.push(
      eurFigure(
        "service.cash_withdrawals",
        "Sorties d'espèces du jour",
        c.withdrawals.total.toFixed(),
        opts(d, {
          status: "real_unvalidated",
          reliability: "high",
          formula: "Σ sorties d'espèces non annulées notées ce jour (fournisseur, banque, pourboires…)",
          sources: src,
        }),
      ),
    );
    figures.push(
      eurFigure(
        "service.cash_expected",
        "Espèces attendues (ventes − sorties)",
        c.expected,
        estOpts(
          "Σ ventes TTC payées en espèces (ventes importées) − Σ sorties d'espèces du jour (pas de fond de caisse)",
        ),
      ),
    );
    figures.push(
      eurFigure(
        "service.cash_gap",
        "Écart de caisse (compté − attendu)",
        c.gap,
        estOpts("Caisse comptée − espèces attendues"),
      ),
    );
    if (main)
      notes.push(
        "Écart de caisse : contrôle de gestion, pas un résultat comptable ; la caisse officielle (Cashpad ou fichier de caisse) n'est jamais modifiée.",
      );
  } else if (can("cash.count")) {
    const cc = schema.cashCounts;
    const [n] = await dbx
      .select({ n: sql<number>`count(*)::int` })
      .from(cc)
      .where(
        and(
          eq(cc.organizationId, ctx.organizationId),
          eq(cc.establishmentId, est),
          eq(cc.businessDay, d),
          eq(cc.kind, "fermeture"),
          sql`${cc.cancelledAt} IS NULL`,
        ),
      );
    figures.push(
      countFigure(
        "service.cash_counts",
        "Comptages de caisse de fermeture",
        Number(n!.n),
        opts(d, {
          formula: "Comptages de fermeture non annulés ce jour",
          sources: ["Comptage de caisse (Service du jour)"],
        }),
      ),
    );
  }
  return { figures, tables: main ? tables : [], notes: main ? notes : [] };
}

async function clockSection(
  ctx: AccessContext,
  est: string,
  d: string,
  main: boolean,
  past: boolean,
  now: Date,
  opts: (d: string, o: Omit<FigureOpts, "period" | "isDemo">) => FigureOpts,
  dbx: DB,
): Promise<Built> {
  const b = await dayBoard(ctx, est, d, now, dbx);
  const rows = b.rows,
    any = rows.length > 0;
  const open = rows.filter((r) => r.planGaps.openSession).length,
    pending = rows.reduce((t, r) => t + r.pending, 0);
  const src = ["Pointeuse et planning (module Équipe)"];
  const o = opts(d, {
    formula: "Salariés prévus ou pointés ce jour (journée de service)",
    sources: src,
    missingReason: "Aucun shift prévu ni pointage ce jour.",
    warnings: pending ? [`${pending} pointage(s) hors ligne à valider, non comptés.`] : [],
  });
  const worked = rows.reduce((t, r) => t + r.sessions.reduce((s, x) => s + (x.workedMinutes ?? 0), 0), 0);
  // Que des périodes sans sortie : durée inconnue (« Donnée manquante »), jamais 0.
  const closedSessions = rows.reduce((t, r) => t + r.sessions.filter((x) => x.workedMinutes !== null).length, 0);
  const workedKnown = any && (closedSessions > 0 || !open);
  const planned = rows.reduce((t, r) => t + r.planned, 0);
  const figures = [
    countFigure("clock.present", "Salariés pointés", any ? rows.filter((r) => r.sessions.length > 0).length : null, o),
    countFigure(
      "clock.late",
      `Arrivées en retard (plus de ${LATE_TOLERANCE_MINUTES} min)`,
      any
        ? rows.filter((r) => r.planGaps.lateMinutes !== null && r.planGaps.lateMinutes > LATE_TOLERANCE_MINUTES).length
        : null,
      o,
    ),
    countFigure(
      "clock.no_clock",
      "Prévus sans pointage",
      any ? rows.filter((r) => r.planGaps.noClock).length : null,
      o,
    ),
    ...(past ? [countFigure("clock.open", "Sorties non pointées", any ? open : null, o)] : []),
    minutesFigure(
      "clock.worked",
      "Heures pointées",
      workedKnown ? worked : null,
      opts(d, {
        status: open || pending ? "estimated" : "real_unvalidated",
        reliability: open || pending ? "medium" : "high",
        formula: "Σ durées des périodes pointées closes (pauses déduites)",
        sources: src,
        missingReason: any ? "Sortie non pointée : durée inconnue." : "Aucun shift prévu ni pointage ce jour.",
        warnings: [
          ...(open ? [`${open} période(s) sans sortie : non comptée(s).`] : []),
          ...(pending ? [`${pending} pointage(s) à valider.`] : []),
        ],
      }),
    ),
    minutesFigure(
      "clock.planned",
      "Heures prévues (planning)",
      any ? planned : null,
      opts(d, {
        formula: "Σ durées des shifts prévus du jour (pauses déduites)",
        sources: ["Planning (module Équipe)"],
        missingReason: "Aucun shift prévu ni pointage ce jour.",
      }),
    ),
  ];
  if (!main) return { figures, tables: [], notes: [] };
  const notes = past ? [] : ["Journée en cours : les sorties non pointées ne sont pas comptées (service en cours)."];
  const tables: ClosingTable[] = any
    ? [
        {
          title: "Détail par salarié (heures, sans montant)",
          columns: ["Salarié", "Prévu", "Pointé", "Écarts"],
          rows: rows.map((r) => [
            r.employee.name,
            r.planned ? fmtMinutes(r.planned) : "",
            r.sessions.length ? (r.worked === null ? "Sortie non pointée" : fmtMinutes(r.worked)) : "",
            r.issues.join(" · "),
          ]),
        },
      ]
    : [];
  return { figures, tables, notes };
}

async function reviewsSection(
  ctx: AccessContext,
  est: string,
  d: string,
  main: boolean,
  opts: (d: string, o: Omit<FigureOpts, "period" | "isDemo">) => FigureOpts,
  dbx: DB,
): Promise<Built> {
  const V = schema.reviews;
  const rows = await dbx
    .select({ rating: V.rating, source: V.source, author: V.author, repliedAt: V.repliedAt, reviewedOn: V.reviewedOn })
    .from(V)
    .where(
      and(
        eq(V.organizationId, ctx.organizationId),
        eq(V.establishmentId, est),
        main ? gt(V.reviewedOn, addDays(d, -90)) : eq(V.reviewedOn, d),
        lte(V.reviewedOn, d),
      ),
    );
  const ofDay = rows.filter((r) => r.reviewedOn === d);
  const src = ["Avis saisis ou importés (module Réputation)"];
  const warn = ["Avis saisis ou importés à la main : Google et Meta ne sont pas connectés (K-085)."];
  const o = opts(d, {
    reliability: "medium",
    formula: "Avis datés du jour",
    sources: src,
    warnings: warn,
    missingReason: "Aucun avis enregistré pour cette journée.",
  });
  const figures = [
    countFigure("reviews.count", "Avis du jour", ofDay.length || null, o),
    ratingFigure(
      "reviews.average",
      "Note moyenne du jour (sur 5)",
      ofDay.map((r) => r.rating),
      { ...o, formula: "Moyenne des notes des avis du jour, 1 décimale" },
    ),
  ];
  if (!main) return { figures, tables: [], notes: [] };
  figures.push(
    ratingFigure(
      "reviews.average90",
      "Note moyenne sur 90 jours (sur 5)",
      rows.map((r) => r.rating),
      {
        ...o,
        period: { from: addDays(d, -89), to: d },
        formula: "Moyenne des notes des 90 derniers jours, 1 décimale",
        missingReason: "Aucun avis sur les 90 derniers jours.",
      },
    ),
  );
  const neg = ofDay.filter((r) => r.rating <= 2 && !r.repliedAt);
  return {
    figures,
    tables: neg.length
      ? [
          {
            title: "Avis négatifs sans réponse",
            columns: ["Source", "Note", "Auteur"],
            rows: neg.slice(0, 5).map((r) => [sourceLabel(r.source), `${r.rating}/5`, r.author ?? ""]),
          },
        ]
      : [],
    notes: [],
  };
}

const addDays = (d: string, n: number) =>
  new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

async function documentsSection(
  ctx: AccessContext,
  est: string,
  d: string,
  opts: (d: string, o: Omit<FigureOpts, "period" | "isDemo">) => FigureOpts,
  dbx: DB,
): Promise<Built> {
  const due = await dueDocuments(ctx, [est], d, dbx);
  const o = opts(d, {
    formula: "Documents actifs lisibles avec votre rôle, échéance ou préavis à signaler à cette date",
    sources: ["Coffre de documents (module Documents)"],
  });
  const expired = due.filter((x) => x.due.state === "expired"),
    soon = due.filter((x) => x.due.state === "soon"),
    notices = due.filter((x) => x.notice.state === "soon" || x.notice.state === "passed");
  return {
    figures: [
      countFigure("docs.expired", "Documents échus", expired.length, o),
      countFigure("docs.soon", "Échéances proches", soon.length, o),
      countFigure("docs.notices", "Préavis à envoyer", notices.length, o),
    ],
    tables: due.length
      ? [
          {
            title: "Échéances à surveiller",
            columns: ["Document", "Catégorie", "Échéance", "État"],
            rows: due
              .slice(0, 15)
              .map((x) => [
                x.title,
                docCategoryLabel(x.category),
                x.expiresOn ? frDay(x.expiresOn) : "",
                x.due.state === "expired" || x.due.state === "soon"
                  ? dueLabel(x.due.state, x.due.days)
                  : noticeLabel(x.notice.state, x.notice.days),
              ]),
          },
        ]
      : [],
    notes: [`État des échéances au ${frDay(d)}, d'après les documents actuels (non historisé, K-147).`],
  };
}

/* ───────── PDF et e-mail ───────── */

const PDF_WIDTHS: Record<string, number> = {
  label: 28,
  value: 14,
  j1: 12,
  weekdayN1: 12,
  dateN1: 12,
  target: 12,
  status: 18,
};

/** Blocs du PDF (séparés du rendu pour être testés sans décoder le PDF). */
export function closingPdfBlocks(r: ClosingReport, title = "Rapport de fermeture"): Block[] {
  const b: Block[] = [
    { kind: "title", text: title },
    {
      kind: "para",
      text: `${r.establishment.name} · ${r.label.replace(/^Fermeture du /, "")}${r.isDemo ? " · DÉMONSTRATION (données fictives)" : ""}`,
      align: "center",
    },
    {
      kind: "para",
      text: `Établi le ${r.generatedAt.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "long", timeStyle: "short" })} par ALTAIR. ${ESTIMATE_DISCLAIMER}${r.inProgress ? " Journée en cours : chiffres provisoires." : ""}`,
      size: 8,
      align: "center",
    },
  ];
  for (const s of r.sections) {
    b.push({ kind: "space", size: 6 }, { kind: "heading", text: s.title });
    if (s.lines.length) {
      const cols = sectionColumns(s);
      const w = (k: string) => PDF_WIDTHS[k] ?? 12;
      b.push({
        kind: "table",
        size: 8,
        columns: [
          { label: "Indicateur", width: w("label") },
          { label: "Jour", width: w("value"), align: "right" },
          ...cols.map((c) => ({ label: c.pdf, width: w(c.key), align: "right" as const })),
          { label: "Statut", width: w("status") },
        ],
        rows: s.lines.map((l) => lineCells(l, cols)),
      });
    }
    for (const t of s.tables) {
      b.push({ kind: "space", size: 4 }, { kind: "para", text: t.title, bold: true, size: 9 });
      if (t.rows.length)
        b.push({
          kind: "table",
          size: 8,
          columns: t.columns.map((c, i) => ({
            label: c,
            width: i === 0 ? 40 : 60 / Math.max(1, t.columns.length - 1),
            align: i === 0 ? ("left" as const) : ("right" as const),
          })),
          rows: t.rows,
        });
      else b.push({ kind: "para", text: t.empty ?? MISSING, size: 8 });
    }
    for (const n of s.notes) b.push({ kind: "para", text: n, size: 8 });
  }
  if (r.hiddenSections.length)
    b.push(
      { kind: "space", size: 6 },
      { kind: "para", text: `Sections non accessibles avec votre rôle : ${r.hiddenSections.join(", ")}.`, size: 8 },
    );
  return b;
}

export async function closingReportPdf(r: ClosingReport, organization: string, title = "Rapport de fermeture") {
  return renderPdf(closingPdfBlocks(r, title), {
    title: `${title} ${r.establishment.name} ${frDay(r.day)}`,
    author: organization,
    footer: `${organization} · ${r.establishment.name} · fermeture du ${frDay(r.day)}`,
  });
}

/** E-mail du rapport de fermeture (même forme que le rapport de gestion : 6 lignes par section au plus, lien, état du PDF). */
export function closingMail(
  r: ClosingReport,
  link: string | null,
  sender: string,
  name = "Rapport de fermeture",
  pdf: "joint" | "trop_lourd" | "non" = "non",
  catchUp: { occurrence: string; sendTime: string } | null = null,
) {
  const lines = r.sections.flatMap((s) => [`\n${s.title}`, ...s.lines.slice(0, 6).map(mailLine)]);
  // Envoi rattrapé (K-142) : même mention que le rapport de gestion.
  const late = catchUp
    ? `Envoi rattrapé : ALTAIR était indisponible à l'heure prévue (${catchUp.occurrence.slice(8, 10)}/${catchUp.occurrence.slice(5, 7)} ${catchUp.sendTime}).\n\n`
    : "";
  return {
    subject: `${name} : ${r.label}${catchUp ? " (envoi rattrapé)" : ""}`,
    text: `Bonjour,\n\n${late}Voici le rapport de fermeture de ${r.establishment.name} (${r.label.replace(/^Fermeture du /, "")}). ${ESTIMATE_DISCLAIMER}\n${lines.join("\n")}\n\n${pdf === "joint" ? "Le rapport complet est joint en PDF. " : pdf === "trop_lourd" ? "Le PDF dépasse 5 Mo : il n'est pas joint, ouvrez-le dans ALTAIR. " : ""}Le rapport complet : ${link ?? "ALTAIR › Rapports › Rapport de fermeture"}\n\n${sender}\n— Envoyé avec ALTAIR.`,
  };
}
