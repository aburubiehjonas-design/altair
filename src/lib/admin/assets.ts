/**
 * Registre des immobilisations et du crédit-bail (v0.162) : règles pures.
 *
 * - Amortissement linéaire indicatif, prorata temporis sur une base de 360 jours (mois de 30 jours), à partir de la date
 *   d'acquisition, par exercice. Le plan officiel (durées, méthode, composants) reste celui de l'expert-comptable :
 *   tout ce qui sort d'ici est une estimation, jamais un résultat comptable.
 * - Montants en chaînes décimales (Money), jamais de flottants.
 */
import { Money, toDecimal } from "@/lib/finance";
import { addDays, addMonthsClamped } from "@/lib/finance/recurrence";

export const ASSET_CATEGORIES = [
  { code: "materiel_cuisine", label: "Matériel de cuisine", lifeMonths: 60 },
  { code: "mobilier", label: "Mobilier de salle et terrasse", lifeMonths: 120 },
  { code: "informatique", label: "Informatique et caisse", lifeMonths: 36 },
  { code: "agencement", label: "Agencements et travaux", lifeMonths: 120 },
  { code: "vehicule", label: "Véhicule", lifeMonths: 60 },
  { code: "autre", label: "Autre", lifeMonths: 60 },
] as const;
export type AssetCategory = (typeof ASSET_CATEGORIES)[number]["code"];
export const assetCategoryLabel = (c: string) => ASSET_CATEGORIES.find((x) => x.code === c)?.label ?? c;
export const defaultLifeMonths = (c: string) => ASSET_CATEGORIES.find((x) => x.code === c)?.lifeMonths ?? 60;
export const LIFE_SOURCE = "Durées d'usage courantes proposées par ALTAIR, à faire valider par l'expert-comptable.";

export const FINANCINGS = [
  { code: "achat", label: "Achat" },
  { code: "credit_bail", label: "Crédit-bail" },
  { code: "location_financiere", label: "Location financière" },
] as const;
export type Financing = (typeof FINANCINGS)[number]["code"];
export const financingLabel = (c: string) => FINANCINGS.find((x) => x.code === c)?.label ?? c;

/**
 * Seuil au-dessous duquel un petit équipement peut en principe passer en charges : 500 € HT (BOI-BIC-CHG-20-30-10,
 * tolérance administrative). Sert à proposer les factures d'achat à immobiliser ; à valider par l'expert-comptable.
 */
export const ASSET_THRESHOLD_HT = "500";
export const ASSET_THRESHOLD_SOURCE =
  "Tolérance administrative de 500 € HT pour le petit matériel (BOI-BIC-CHG-20-30-10), à valider par l'expert-comptable.";

const ymd = (iso: string) => [Number(iso.slice(0, 4)), Number(iso.slice(5, 7)), Number(iso.slice(8, 10))] as const;

/** Jours entre deux dates sur une base 30/360 européenne, bornes incluses (du 01/01 au 31/12 = 360). */
export function days360(from: string, to: string): number {
  if (to < from) return 0;
  const [y1, m1, d1r] = ymd(from);
  const end = addDays(to, 1);
  const [y2, m2, d2r] = ymd(end);
  const d1 = Math.min(d1r, 30),
    d2 = Math.min(d2r, 30);
  return (y2 - y1) * 360 + (m2 - m1) * 30 + (d2 - d1);
}

const lastDayOfMonth = (y: number, m: number) =>
  `${y}-${String(m).padStart(2, "0")}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;

/** Exercice contenant une date, pour un mois de clôture donné (12 = année civile). */
export function fiscalYearOf(date: string, endMonth: number): { from: string; to: string } {
  const [y, m] = ymd(date);
  const endYear = m <= endMonth ? y : y + 1;
  return { from: addDays(lastDayOfMonth(endYear - 1, endMonth), 1), to: lastDayOfMonth(endYear, endMonth) };
}

export interface DepreciableAsset {
  acquiredOn: string;
  amountHt: string;
  usefulLifeMonths: number;
  disposedOn?: string | null;
}
export interface ScheduleRow {
  from: string;
  to: string;
  dotation: string;
  cumulated: string;
  netBookValue: string;
}

/** Plan d'amortissement linéaire indicatif, un exercice par ligne, jusqu'à amortissement complet ou sortie. */
export function depreciationSchedule(a: DepreciableAsset, fiscalYearEndMonth = 12): ScheduleRow[] {
  const cost = Money.of(a.amountHt);
  if (cost.isZero() || cost.isNegative() || a.usefulLifeMonths <= 0) return [];
  const totalDays = a.usefulLifeMonths * 30;
  const lastDay = addDays(addMonthsClamped(a.acquiredOn, a.usefulLifeMonths), -1);
  const stop = a.disposedOn && a.disposedOn < lastDay ? a.disposedOn : lastDay;
  const rows: ScheduleRow[] = [];
  let cumulated = Money.zero();
  let fy = fiscalYearOf(a.acquiredOn, fiscalYearEndMonth);
  for (let i = 0; i < 60 && fy.from <= stop; i++) {
    const from = fy.from < a.acquiredOn ? a.acquiredOn : fy.from;
    const to = fy.to > stop ? stop : fy.to;
    const isLast = to === lastDay;
    let dot = isLast ? cost.sub(cumulated) : cost.mul(days360(from, to)).div(totalDays).round();
    if (cumulated.add(dot).compare(cost) > 0) dot = cost.sub(cumulated);
    cumulated = cumulated.add(dot);
    rows.push({
      from,
      to,
      dotation: dot.toFixed(),
      cumulated: cumulated.toFixed(),
      netBookValue: cost.sub(cumulated).toFixed(),
    });
    if (isLast || cumulated.equals(cost)) break;
    fy = fiscalYearOf(addDays(fy.to, 1), fiscalYearEndMonth);
  }
  return rows;
}

/** Valeur nette comptable indicative à une date : coût − amortissements cumulés jusqu'à cette date incluse. */
export function netBookValueAt(a: DepreciableAsset, date: string): string {
  if (date < a.acquiredOn) return Money.of(a.amountHt).toFixed();
  const cost = Money.of(a.amountHt);
  const days = Math.min(days360(a.acquiredOn, date), a.usefulLifeMonths * 30);
  const dep =
    days >= a.usefulLifeMonths * 30
      ? cost
      : cost
          .mul(days)
          .div(a.usefulLifeMonths * 30)
          .round();
  return cost.sub(dep).toFixed();
}

/** Dotation de l'exercice qui contient `date`. */
export function dotationForYear(a: DepreciableAsset, date: string, fiscalYearEndMonth = 12): string {
  const fy = fiscalYearOf(date, fiscalYearEndMonth);
  return (
    depreciationSchedule(a, fiscalYearEndMonth).find((r) => r.from >= fy.from && r.to <= fy.to)?.dotation ?? "0.00"
  );
}

export interface Lease {
  acquiredOn: string;
  leaseMonthlyHt: string;
  leaseEndOn: string;
  leaseResidualHt?: string | null;
}

/** Mensualités restant dues après `today` (mois entamés comptés) et engagement total restant, option d'achat comprise. */
export function leaseRemaining(l: Lease, today: string): { months: number; remainingHt: string; ended: boolean } {
  if (today >= l.leaseEndOn) return { months: 0, remainingHt: "0.00", ended: true };
  const start = today < l.acquiredOn ? l.acquiredOn : today;
  const [y1, m1] = ymd(start),
    [y2, m2, d2] = ymd(l.leaseEndOn);
  const [, , d1] = ymd(l.acquiredOn);
  let months = (y2 - y1) * 12 + (m2 - m1) + (d2 >= d1 ? 1 : 0);
  if (start === l.acquiredOn) months = Math.max(months, 1);
  months = Math.max(0, months);
  const total = Money.of(l.leaseMonthlyHt)
    .mul(months)
    .add(Money.of(l.leaseResidualHt ?? "0"));
  return { months, remainingHt: total.toFixed(), ended: false };
}

/** Une facture d'achat (HT) atteint-elle le seuil d'immobilisation ? */
export const reachesAssetThreshold = (totalHt: string) =>
  toDecimal(totalHt, "Total HT").gte(toDecimal(ASSET_THRESHOLD_HT));
