/** Ventes détaillées : tableaux par service, serveur, table et canal (FIN-SALES-008). */
import { D } from "./decimal";
import { ExactSum } from "./exact-sum";
import { Money } from "./money";
import { type Reliability } from "./data-status";
import { allocate } from "./allocation";
import { NOT_PROVIDED, coverageReliability } from "./sales-metrics-commun";
import {
  PART_IMPOSSIBLE,
  V2_MISSING,
  aggregate,
  pct2,
  type AnalysisLineInput,
  type Fig,
  type GroupBreakdown,
  type GroupRow,
} from "./sales-detail-commun";

interface GroupOptions {
  formula: string;
  missing: string;
  order?: (a: GroupRow, b: GroupRow) => number;
  dayKey?: (x: AnalysisLineInput) => string;
  daysLabel?: string;
}

/** Une ligne du tableau : `share` est sa part du CA, null si elle n'est pas calculable. */
function groupRow(
  e: { key: string; label: string; lines: AnalysisLineInput[]; a: ReturnType<typeof aggregate> },
  share: Money | null,
  { fig, prefix, opts, rel, warn }: { fig: Fig; prefix: string; opts: GroupOptions; rel: Reliability; warn: string[] },
): GroupRow {
  const id = `${prefix}_${e.key}`;
  const days = opts.dayKey ? new Set(e.lines.map(opts.dayKey)).size : e.a.days;
  const allQty = e.a.qtyLines === e.a.lines;
  const discBase = e.a.discTtc.add(e.a.disc);
  return {
    key: e.key,
    label: e.label,
    ht: fig(
      `${id}_ht`,
      `CA HT — ${e.label}`,
      e.a.ht.toFixed(),
      "EUR",
      rel,
      `Σ montant HT des lignes « ${e.label} » (${opts.formula})`,
      warn,
    ),
    ttc: fig(
      `${id}_ttc`,
      `CA TTC — ${e.label}`,
      e.a.ttc.toFixed(),
      "EUR",
      rel,
      `Σ montant TTC des lignes « ${e.label} »`,
      warn,
    ),
    sharePct: fig(
      `${id}_share`,
      `Part du CA HT — ${e.label}`,
      share ? share.toFixed() : null,
      "percent",
      rel,
      "CA HT de la ligne ÷ CA HT renseigné × 100, réparti au centième (plus fort reste)",
      share ? warn : [PART_IMPOSSIBLE],
    ),
    tickets: fig(
      `${id}_tickets`,
      `Tickets — ${e.label}`,
      String(e.a.tickets),
      "count",
      rel,
      "Tickets distincts ayant au moins une ligne de ce groupe (un ticket partagé compte dans chaque groupe)",
    ),
    covers: fig(
      `${id}_covers`,
      `Couverts — ${e.label}`,
      e.a.coverLines ? String(e.a.covers) : null,
      "count",
      rel,
      "Σ couverts déclarés (portés par la première ligne du ticket)",
      e.a.coverLines ? [] : ["Couverts absents : Donnée manquante."],
    ),
    averageTicketTtc: fig(
      `${id}_avg_ticket`,
      `Ticket moyen TTC — ${e.label}`,
      e.a.tickets ? e.a.ttc.div(e.a.tickets).round().toFixed() : null,
      "EUR",
      rel,
      "CA TTC du groupe ÷ tickets du groupe, arrondi au centime",
    ),
    averageCoverTtc: fig(
      `${id}_avg_cover`,
      `Dépense par couvert TTC — ${e.label}`,
      e.a.coverLines && e.a.covers > 0 ? e.a.seatedTtc.div(e.a.covers).round().toFixed() : null,
      "EUR",
      "medium",
      "CA TTC des tickets avec couverts ÷ couverts du groupe, arrondi au centime",
      e.a.coverLines ? [] : ["Couverts absents : Donnée manquante."],
    ),
    items: fig(
      `${id}_items`,
      `Articles — ${e.label}`,
      allQty ? e.a.qty.toFixed(3) : null,
      "count",
      rel,
      "Σ quantités",
      allQty ? [] : [V2_MISSING("« quantite » sur chaque ligne")],
    ),
    itemsPerTicket: fig(
      `${id}_ipt`,
      `Articles par ticket — ${e.label}`,
      allQty && e.a.tickets ? e.a.qty.div(e.a.tickets).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2) : null,
      "count",
      rel,
      "Σ quantités ÷ tickets du groupe",
      allQty ? [] : [V2_MISSING("« quantite » sur chaque ligne")],
    ),
    discountTtc: fig(
      `${id}_disc`,
      `Remises TTC — ${e.label}`,
      e.a.discLines ? e.a.disc.toFixed() : null,
      "EUR",
      rel,
      "Σ remise_ttc",
      e.a.discLines ? [] : [V2_MISSING("« remise_ttc »")],
    ),
    compTtc: fig(
      `${id}_comp`,
      `Offerts TTC — ${e.label}`,
      e.a.compLines ? e.a.comp.toFixed() : null,
      "EUR",
      rel,
      "Σ offert_ttc (valeur carte, hors CA)",
      e.a.compLines ? [] : [V2_MISSING("« offert_ttc »")],
    ),
    discountRatePct: fig(
      `${id}_disc_rate`,
      `Taux de remise — ${e.label}`,
      e.a.discLines && !discBase.isZero() && !discBase.isNegative()
        ? e.a.disc.div(discBase.amount).mul(100).round().toFixed()
        : null,
      "percent",
      rel,
      "Remises TTC ÷ (CA TTC + remises TTC) × 100, sur les fichiers qui donnent la remise, arrondi au centième",
      e.a.discLines ? [] : [V2_MISSING("« remise_ttc »")],
    ),
    refundLines: fig(
      `${id}_refunds`,
      `Lignes négatives — ${e.label}`,
      String(e.a.refunds),
      "count",
      rel,
      "Lignes dont le montant TTC ou la quantité est négatif",
    ),
    days: fig(
      `${id}_days`,
      `${opts.daysLabel ?? "Jours de vente"} — ${e.label}`,
      String(days),
      "count",
      rel,
      opts.dayKey
        ? `${opts.daysLabel ?? "Occurrences"} distinctes avec au moins une vente`
        : "Jours (par établissement) avec au moins une vente du groupe",
    ),
    averageHtPerDay: fig(
      `${id}_avg_day`,
      `CA HT moyen par ${opts.daysLabel ? "occurrence" : "jour de vente"} — ${e.label}`,
      days ? e.a.ht.div(days).round().toFixed() : null,
      "EUR",
      rel,
      `CA HT du groupe ÷ ${opts.daysLabel ?? "jours de vente"}, arrondi au centime`,
    ),
  };
}

export function groupBy(
  fig: Fig,
  ls: readonly AnalysisLineInput[],
  prefix: string,
  keyFn: (x: AnalysisLineInput) => { key: string; label: string } | null,
  opts: GroupOptions,
): GroupBreakdown {
  const map = new Map<string, { label: string; lines: AnalysisLineInput[] }>();
  const knownSum = new ExactSum(),
    allSum = new ExactSum();
  let known = 0;
  for (const x of ls) {
    const k = keyFn(x);
    allSum.addAbs(x.amountHt);
    if (!k) continue;
    knownSum.addAbs(x.amountHt);
    known++;
    const cur = map.get(k.key);
    if (cur) cur.lines.push(x);
    else map.set(k.key, { label: k.label, lines: [x] });
  }
  if (!known)
    return {
      rows: [],
      coverage: fig(`${prefix}_coverage`, "Couverture", null, "percent", "none", opts.formula, [opts.missing]),
    };
  const knownAbs = knownSum.toDecimal(),
    allAbs = allSum.toDecimal();
  const cov = allAbs.isZero() ? new D(known).div(ls.length) : knownAbs.div(allAbs);
  const rel = coverageReliability(cov);
  const warn = cov.lt(1)
    ? [
        `${pct2(new D(1).minus(cov)).replace(".", ",")} % du CA HT sans cette information (« ${NOT_PROVIDED} ») : exclu de ce tableau.`,
      ]
    : [];
  const entries = [...map.entries()].map(([key, v]) => ({
    key,
    label: v.label,
    lines: v.lines,
    a: aggregate(v.lines),
  }));
  const total = Money.sum(entries.map((e) => e.a.ht));
  const shareable = entries.every((e) => !e.a.ht.isNegative()) && !total.isZero() && !total.isNegative();
  entries.sort((x, y) => y.a.ht.compare(x.a.ht) || x.label.localeCompare(y.label, "fr"));
  const shares = shareable
    ? allocate(
        Money.of("100"),
        entries.map((e) => e.a.ht.amount),
      )
    : null;
  const rows = entries.map((e, i) => groupRow(e, shares?.[i] ?? null, { fig, prefix, opts, rel, warn }));
  if (opts.order) rows.sort(opts.order);
  return {
    rows,
    coverage: fig(
      `${prefix}_coverage`,
      "Couverture",
      pct2(cov),
      "percent",
      rel,
      "CA HT (valeur absolue) des lignes renseignées ÷ CA HT total (valeur absolue) × 100",
      warn,
    ),
  };
}
