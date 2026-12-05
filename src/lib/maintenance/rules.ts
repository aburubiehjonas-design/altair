/**
 * Règles pures du cycle d'une panne (v0.158) : étape affichée, rapprochement d'une facture Pennylane avec le devis
 * validé (réparateur + montant + date), et tableau des coûts de réparation et d'entretien par mois, équipement et réparateur.
 * Montants en Decimal (jamais de flottant).
 */
import { D } from "@/lib/finance/decimal";
import { labelSimilarity } from "@/lib/finance/document-match";

export const QUOTE_STATUSES = [
  { code: "a_valider", label: "À valider" },
  { code: "valide", label: "Validé" },
  { code: "refuse", label: "Refusé" },
] as const;
export type QuoteStatus = (typeof QUOTE_STATUSES)[number]["code"];
export const quoteStatusLabel = (c: string) => QUOTE_STATUSES.find((x) => x.code === c)?.label ?? c;

export const COST_KINDS = [
  { code: "reparation", label: "Réparations" },
  { code: "entretien", label: "Entretien" },
  { code: "controle", label: "Contrôles réglementaires" },
] as const;
export type CostKind = (typeof COST_KINDS)[number]["code"];
export const costKindLabel = (c: string) => COST_KINDS.find((x) => x.code === c)?.label ?? c;
/** Type d'intervention → famille de coût. */
export const kindOfIntervention = (k: string, hasIssue: boolean): CostKind => (hasIssue || k === "curative" ? "reparation" : k === "reglementaire" ? "controle" : "entretien");

export const INVOICE_SOURCES: Record<string, string> = { pennylane: "Pennylane", document: "PDF déposé", saisie: "Saisie" };

/* ──────────────── Étapes d'une panne ──────────────── */

export const ISSUE_STAGES = [
  { code: "signalee", label: "Signalée" },
  { code: "devis", label: "Devis reçu" },
  { code: "valide", label: "Devis validé" },
  { code: "reparee", label: "Réparée" },
  { code: "cloturee", label: "Facture rattachée" },
] as const;
export type IssueStage = (typeof ISSUE_STAGES)[number]["code"];

/**
 * Étape d'une panne : clôturée quand elle est réparée et que sa facture est rattachée (ou réparée sans devis ni frais
 * attendus) ; sinon réparée, devis validé, devis reçu ou signalée.
 */
export function issueStage(i: { status: string; quotes: { status: string }[]; invoices: number }): { stage: IssueStage; closed: boolean; waitingInvoice: boolean } {
  const validated = i.quotes.some((q) => q.status === "valide");
  if (i.status === "resolu") {
    const waitingInvoice = validated && i.invoices === 0;
    return { stage: i.invoices > 0 ? "cloturee" : "reparee", closed: !waitingInvoice, waitingInvoice };
  }
  if (validated) return { stage: "valide", closed: false, waitingInvoice: false };
  if (i.quotes.some((q) => q.status === "a_valider")) return { stage: "devis", closed: false, waitingInvoice: false };
  return { stage: "signalee", closed: false, waitingInvoice: false };
}

/* ──────────────── Rapprochement d'une facture Pennylane ──────────────── */

/** Écart de montant toléré entre devis validé et facture (déplacement, pièce un peu plus chère…). */
export const AMOUNT_TOLERANCE_PCT = 10;
/** Factures examinées : à partir de 15 jours avant le devis. */
export const MATCH_DAYS_BEFORE = 15;
export const NAME_MIN_SIMILARITY = 0.6;

export interface MatchTarget { repairer: string; amountHt: string | null; amountTtc: string | null; from: string }
export interface MatchCandidate { id: string; thirdParty: string | null; label: string | null; number: string | null; date: string | null; amountTtc: string | null; amountHt: string | null }
export interface ScoredCandidate { candidate: MatchCandidate; nameScore: number; amountOk: boolean; amountGapPct: number | null; reason: string }

const pct = (a: string, b: string) => {
  const base = new D(b);
  return base.isZero() ? (new D(a).isZero() ? 0 : 100) : new D(a).minus(base).abs().div(base).times(100).toNumber();
};

/** Écart (en %) entre la facture et le devis, sur la base comparable (HT/HT, TTC/TTC, ou TTC facture contre HT du devis + TVA 0 à 20 %). */
export function amountGap(t: Pick<MatchTarget, "amountHt" | "amountTtc">, c: Pick<MatchCandidate, "amountHt" | "amountTtc">): number | null {
  if (t.amountHt && c.amountHt) return pct(c.amountHt, t.amountHt);
  if (t.amountTtc && c.amountTtc) return pct(c.amountTtc, t.amountTtc);
  if (t.amountHt && c.amountTtc) {
    // Sans TTC sur le devis : la facture TTC doit se situer entre HT et HT + 20 % de TVA.
    const ttc = new D(c.amountTtc), ht = new D(t.amountHt);
    if (ttc.gte(ht) && ttc.lte(ht.times("1.2"))) return 0;
    return Math.min(pct(c.amountTtc, t.amountHt), pct(c.amountTtc, ht.times("1.2").toFixed(2)));
  }
  if (t.amountTtc && c.amountHt) {
    const ht = new D(c.amountHt), ttc = new D(t.amountTtc);
    if (ht.lte(ttc) && ht.times("1.2").gte(ttc)) return 0;
    return Math.min(pct(c.amountHt, t.amountTtc), pct(ht.times("1.2").toFixed(2), t.amountTtc));
  }
  return null;
}

const fmt = (iso: string | null) => (iso ? iso.split("-").reverse().join("/") : "date inconnue");

/** Factures candidates d'un réparateur, triées (montant proche puis date proche du devis). */
export function scoreCandidates(t: MatchTarget, candidates: readonly MatchCandidate[]): ScoredCandidate[] {
  const out: ScoredCandidate[] = [];
  for (const c of candidates) {
    if (c.date && c.date < minusDays(t.from, MATCH_DAYS_BEFORE)) continue;
    const nameScore = Math.max(c.thirdParty ? labelSimilarity(t.repairer, c.thirdParty) : 0, c.label && normalized(c.label).includes(normalized(t.repairer)) ? 0.8 : 0);
    if (nameScore < NAME_MIN_SIMILARITY) continue;
    const gap = amountGap(t, c);
    const amountOk = gap !== null && gap <= AMOUNT_TOLERANCE_PCT;
    const reason = `Réparateur « ${c.thirdParty ?? c.label ?? "?"} », facture du ${fmt(c.date)}${gap === null ? ", montant non comparable" : amountOk ? (gap === 0 ? ", même montant que le devis" : `, montant à ${gap.toFixed(1).replace(".", ",")} % du devis`) : `, montant éloigné du devis (${gap.toFixed(0)} %)`}`;
    out.push({ candidate: c, nameScore, amountOk, amountGapPct: gap, reason });
  }
  const dist = (c: MatchCandidate) => (c.date ? Math.abs(Date.parse(c.date) - Date.parse(t.from)) : Number.MAX_SAFE_INTEGER);
  return out.sort((a, b) => Number(b.amountOk) - Number(a.amountOk) || (a.amountGapPct ?? 1e9) - (b.amountGapPct ?? 1e9) || dist(a.candidate) - dist(b.candidate));
}

/**
 * Rattachement automatique : seulement si UNE seule facture du réparateur colle au montant du devis validé.
 * Deux factures possibles ou un montant éloigné : proposées, jamais rattachées sans quelqu'un.
 */
export function autoMatch(scored: readonly ScoredCandidate[]): ScoredCandidate | null {
  const ok = scored.filter((s) => s.amountOk);
  return ok.length === 1 ? ok[0]! : null;
}

const normalized = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
function minusDays(iso: string, n: number) { return new Date(Date.parse(`${iso}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10); }

/* ──────────────── Tableau des coûts ──────────────── */

export interface CostLine {
  /** AAAA-MM-JJ. */
  date: string;
  equipmentId: string;
  equipmentName: string;
  /** Type d'équipement (froid, cuisson, lave-vaisselle…) pour la répartition par catégorie. */
  equipmentKind?: string | null;
  repairer: string | null;
  kind: CostKind;
  amountHt: string | null;
  amountTtc: string | null;
  source: "facture" | "intervention";
}

export interface CostBucket { totalHt: string; count: number; ttcOnly: string; ttcOnlyCount: number }
export interface CostReport {
  year: number;
  months: CostBucket[];
  total: CostBucket;
  byKind: { kind: CostKind; label: string; bucket: CostBucket }[];
  byEquipment: { id: string; name: string; months: string[]; bucket: CostBucket }[];
  byRepairer: { name: string; bucket: CostBucket }[];
  /** Par catégorie d'équipement (code de type d'équipement). */
  byCategory: { code: string; bucket: CostBucket }[];
}

const empty = (): CostBucket => ({ totalHt: "0.00", count: 0, ttcOnly: "0.00", ttcOnlyCount: 0 });
function add(b: CostBucket, l: CostLine) {
  b.count += 1;
  if (l.amountHt !== null) b.totalHt = new D(b.totalHt).plus(new D(l.amountHt)).toFixed(2);
  else if (l.amountTtc !== null) { b.ttcOnly = new D(b.ttcOnly).plus(new D(l.amountTtc)).toFixed(2); b.ttcOnlyCount += 1; }
}

/** Coûts d'une année : par mois, par famille, par équipement (avec le détail mensuel HT) et par réparateur. */
export function buildCostReport(year: number, lines: readonly CostLine[]): CostReport {
  const months = Array.from({ length: 12 }, empty);
  const total = empty();
  const kinds = new Map<CostKind, CostBucket>(COST_KINDS.map((k) => [k.code, empty()]));
  const eqs = new Map<string, { id: string; name: string; months: CostBucket[]; bucket: CostBucket }>();
  const reps = new Map<string, { name: string; bucket: CostBucket }>();
  const cats = new Map<string, CostBucket>();
  for (const l of lines) {
    if (Number(l.date.slice(0, 4)) !== year) continue;
    const m = Number(l.date.slice(5, 7)) - 1;
    add(months[m]!, l); add(total, l); add(kinds.get(l.kind)!, l);
    const e = eqs.get(l.equipmentId) ?? { id: l.equipmentId, name: l.equipmentName, months: Array.from({ length: 12 }, empty), bucket: empty() };
    add(e.months[m]!, l); add(e.bucket, l); eqs.set(l.equipmentId, e);
    const rName = l.repairer?.trim() || "Réparateur non renseigné";
    const key = normalized(rName) || rName;
    const r = reps.get(key) ?? { name: rName, bucket: empty() };
    add(r.bucket, l); reps.set(key, r);
    const c = l.equipmentKind ?? "autre";
    const cb = cats.get(c) ?? empty();
    add(cb, l); cats.set(c, cb);
  }
  const byTotal = (a: { bucket: CostBucket }, b: { bucket: CostBucket }) => new D(b.bucket.totalHt).comparedTo(new D(a.bucket.totalHt)) || b.bucket.count - a.bucket.count;
  return {
    year, months, total,
    byKind: COST_KINDS.map((k) => ({ kind: k.code, label: k.label, bucket: kinds.get(k.code)! })),
    byEquipment: [...eqs.values()].sort(byTotal).map((e) => ({ id: e.id, name: e.name, months: e.months.map((b) => b.totalHt), bucket: e.bucket })),
    byRepairer: [...reps.values()].sort(byTotal),
    byCategory: [...cats.entries()].map(([code, bucket]) => ({ code, bucket })).sort(byTotal),
  };
}

/* ──────────────── Budget, équipements trop chers, garantie ──────────────── */

/**
 * Budget annuel : consommé (%), reste, et rythme : le budget au prorata des jours écoulés de l'année (au jour `to`).
 * « En avance sur le budget » quand la dépense dépasse ce prorata. Une estimation de gestion, pas un résultat comptable.
 */
export function budgetStatus(budgetHt: string, spentHt: string, year: number, to: string) {
  const budget = new D(budgetHt), spent = new D(spentHt);
  const start = Date.UTC(year, 0, 1), end = Date.UTC(year + 1, 0, 1);
  const days = Math.round((end - start) / 86_400_000);
  const elapsed = Math.min(days, Math.max(0, Math.round((Date.parse(`${to}T00:00:00Z`) - start) / 86_400_000) + 1));
  const prorata = budget.times(elapsed).div(days);
  return {
    budgetHt: budget.toFixed(2), spentHt: spent.toFixed(2),
    remainingHt: budget.minus(spent).toFixed(2),
    consumedPct: budget.gt(0) ? spent.times(100).div(budget).toDecimalPlaces(0).toFixed(0) : null,
    prorataHt: prorata.toFixed(2),
    overPace: spent.gt(prorata),
    over: spent.gt(budget),
  };
}

/** Seuil de répétition : à partir de 3 réparations en 12 mois, un équipement est signalé même sans prix d'achat connu. */
export const REPEAT_REPAIRS = 3;

/**
 * Équipements qui coûtent trop cher : réparations des 12 derniers mois ≥ seuil du prix d'achat (repairVerdict),
 * ou au moins REPEAT_REPAIRS réparations. Raison lisible pour chacun ; triés du plus cher au moins cher.
 */
export function costlyEquipment<T extends { id: string; name: string; cost12Ht: string | null; repairs12: number; verdict: { ratioPct: number; replace: boolean } | null }>(rows: readonly T[]) {
  return rows.flatMap((r) => {
    const reasons: string[] = [];
    if (r.verdict?.replace) reasons.push(`réparations des 12 derniers mois = ${r.verdict.ratioPct} % du prix d'achat`);
    if (r.repairs12 >= REPEAT_REPAIRS) reasons.push(`${r.repairs12} réparations en 12 mois`);
    return reasons.length ? [{ ...r, reasons }] : [];
  }).sort((a, b) => new D(b.cost12Ht ?? "0").comparedTo(new D(a.cost12Ht ?? "0")));
}

/** Réparation facturée alors que l'équipement était encore sous garantie (à vérifier avec le réparateur). */
export function paidUnderWarranty(kind: string, invoiceDate: string, warrantyUntil: string | null): boolean {
  return kind === "reparation" && !!warrantyUntil && invoiceDate <= warrantyUntil;
}

/** Part du chiffre d'affaires HT (en %, 1 décimale) ; null sans chiffre d'affaires. */
export function shareOfRevenue(costHt: string, revenueHt: string | null): string | null {
  if (revenueHt === null || new D(revenueHt).lte(0)) return null;
  return new D(costHt).times(100).div(new D(revenueHt)).toDecimalPlaces(1).toFixed(1);
}
