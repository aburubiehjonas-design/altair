/**
 * Règles pures du cycle d'une panne (v0.158) : étape affichée, rapprochement d'une facture Pennylane avec le devis
 * validé (réparateur + montant + date), et tableau des coûts de réparation et d'entretien par mois, équipement et réparateur.
 * Montants en Decimal (jamais de flottant).
 */
import { cleNom } from "@/lib/format/sans-accent";
import { D, toDecimal } from "@/lib/finance/decimal";
import { labelSimilarity } from "@/lib/finance/document-match";

export const QUOTE_STATUSES = [
  { code: "a_valider", label: "À valider" },
  { code: "valide", label: "Validé" },
  { code: "refuse", label: "Refusé" },
] as const;
export const quoteStatusLabel = (c: string) => QUOTE_STATUSES.find((x) => x.code === c)?.label ?? c;

export const COST_KINDS = [
  { code: "reparation", label: "Réparations" },
  { code: "entretien", label: "Entretien" },
  { code: "controle", label: "Contrôles réglementaires" },
] as const;
export type CostKind = (typeof COST_KINDS)[number]["code"];
/** Type d'intervention → famille de coût. */
export const kindOfIntervention = (k: string, hasIssue: boolean): CostKind =>
  hasIssue || k === "curative" ? "reparation" : k === "reglementaire" ? "controle" : "entretien";

export const INVOICE_SOURCES: Record<string, string> = {
  pennylane: "Pennylane",
  document: "PDF déposé",
  saisie: "Saisie",
};

/* ──────────────── Étapes d'une panne ──────────────── */

export const ISSUE_STAGES = [
  { code: "signalee", label: "Signalée" },
  { code: "devis", label: "Devis reçu" },
  { code: "valide", label: "Devis validé" },
  { code: "reparee", label: "Réparée" },
  { code: "cloturee", label: "Facture rattachée" },
] as const;
export type IssueStage = (typeof ISSUE_STAGES)[number]["code"];

/** Panne prise en charge sans devis : la barre disait encore « Signalée », à côté du badge « Prise en charge » (C06-444). */
export const stagesFor = (status: string): readonly { code: IssueStage; label: string }[] =>
  status === "en_cours"
    ? ISSUE_STAGES.map((x) => (x.code === "signalee" ? { ...x, label: "Prise en charge" } : x))
    : ISSUE_STAGES;

/**
 * Étapes lues par qui ne voit ni devis ni factures : une panne réparée sans devis y montrait « Devis reçu » et « Devis validé »
 * cochés (C06-271). Seul ce que la personne connaît est dit.
 */
export const TEAM_STAGES = [
  { code: "ouvert", label: "Signalée" },
  { code: "en_cours", label: "Prise en charge" },
  { code: "resolu", label: "Réparée" },
] as const;

/**
 * Étape d'une panne : clôturée quand elle est réparée et que sa facture est rattachée (ou réparée sans devis ni frais
 * attendus) ; sinon réparée, devis validé, devis reçu ou signalée.
 */
export function issueStage(i: { status: string; quotes: { status: string }[]; invoices: number }): {
  stage: IssueStage;
  closed: boolean;
  waitingInvoice: boolean;
} {
  const validated = i.quotes.some((q) => q.status === "valide");
  if (i.status === "resolu") {
    const waitingInvoice = validated && i.invoices === 0;
    return { stage: i.invoices > 0 ? "cloturee" : "reparee", closed: !waitingInvoice, waitingInvoice };
  }
  if (validated) return { stage: "valide", closed: false, waitingInvoice: false };
  if (i.quotes.some((q) => q.status === "a_valider")) return { stage: "devis", closed: false, waitingInvoice: false };
  return { stage: "signalee", closed: false, waitingInvoice: false };
}

/** Étapes passées sans avoir eu lieu (réparée sans devis validé, par exemple) : jamais montrées comme faites. */
export function skippedStages(i: { quotes: { status: string }[] }): Set<IssueStage> {
  const skipped = new Set<IssueStage>();
  if (!i.quotes.length) skipped.add("devis");
  if (!i.quotes.some((q) => q.status === "valide")) skipped.add("valide");
  return skipped;
}

/* ──────────────── Rapprochement d'une facture Pennylane ──────────────── */

/** Écart de montant toléré entre devis validé et facture (déplacement, pièce un peu plus chère…). */
export const AMOUNT_TOLERANCE_PCT = 10;
/** Factures examinées : à partir de 15 jours avant le devis. */
export const MATCH_DAYS_BEFORE = 15;
/**
 * Au-delà de six mois après la réparation, une facture du même réparateur au même prix est celle d'une autre visite : elle
 * reste proposée, une personne choisit. Avant, elle se rattachait seule à la vieille panne jamais facturée (C06-116).
 */
export const MATCH_DAYS_AFTER_REPAIR = 180;
export const NAME_MIN_SIMILARITY = 0.6;

export interface MatchTarget {
  repairer: string;
  amountHt: string | null;
  amountTtc: string | null;
  from: string;
}
export interface MatchCandidate {
  id: string;
  thirdParty: string | null;
  label: string | null;
  number: string | null;
  date: string | null;
  amountTtc: string | null;
  amountHt: string | null;
}
export interface ScoredCandidate {
  candidate: MatchCandidate;
  nameScore: number;
  amountOk: boolean;
  amountGapPct: number | null;
  reason: string;
}

const pct = (a: string, b: string) => {
  const base = new D(b);
  return base.isZero() ? (new D(a).isZero() ? 0 : 100) : new D(a).minus(base).abs().div(base).times(100).toNumber();
};

/** Écart (en %) entre la facture et le devis, sur la base comparable (HT/HT, TTC/TTC, ou TTC facture contre HT du devis + TVA 0 à 20 %). */
export function amountGap(
  t: Pick<MatchTarget, "amountHt" | "amountTtc">,
  c: Pick<MatchCandidate, "amountHt" | "amountTtc">,
): number | null {
  if (t.amountHt && c.amountHt) return pct(c.amountHt, t.amountHt);
  if (t.amountTtc && c.amountTtc) return pct(c.amountTtc, t.amountTtc);
  if (t.amountHt && c.amountTtc) {
    // Sans TTC sur le devis : la facture TTC doit se situer entre HT et HT + 20 % de TVA.
    const ttc = new D(c.amountTtc),
      ht = new D(t.amountHt);
    if (ttc.gte(ht) && ttc.lte(ht.times("1.2"))) return 0;
    return Math.min(pct(c.amountTtc, t.amountHt), pct(c.amountTtc, ht.times("1.2").toFixed(2)));
  }
  if (t.amountTtc && c.amountHt) {
    const ht = new D(c.amountHt),
      ttc = new D(t.amountTtc);
    if (ht.lte(ttc) && ht.times("1.2").gte(ttc)) return 0;
    return Math.min(pct(c.amountHt, t.amountTtc), pct(ht.times("1.2").toFixed(2), t.amountTtc));
  }
  return null;
}

const fmt = (iso: string | null) => (iso ? iso.split("-").reverse().join("/") : "date inconnue");

/** Factures candidates d'un réparateur, triées (montant proche puis date proche du devis). */
export function scoreCandidates(t: MatchTarget, candidates: readonly MatchCandidate[]): ScoredCandidate[] {
  const out: ScoredCandidate[] = [];
  // Mots entiers, et un nom qui en contient : « Ali » n'est pas dans « alimentation » (C06-268).
  const name = cleNom(t.repairer);
  for (const c of candidates) {
    if (c.date && c.date < minusDays(t.from, MATCH_DAYS_BEFORE)) continue;
    const nameScore = Math.max(
      c.thirdParty ? labelSimilarity(t.repairer, c.thirdParty) : 0,
      name && c.label && ` ${cleNom(c.label)} `.includes(` ${name} `) ? 0.8 : 0,
    );
    if (nameScore < NAME_MIN_SIMILARITY) continue;
    const gap = amountGap(t, c);
    const amountOk = gap !== null && gap <= AMOUNT_TOLERANCE_PCT;
    const reason = `Réparateur « ${c.thirdParty ?? c.label ?? "?"} », facture du ${fmt(c.date)}${gap === null ? ", montant non comparable" : amountOk ? (gap === 0 ? ", même montant que le devis" : `, montant à ${gap.toFixed(1).replace(".", ",")} % près du devis`) : `, montant éloigné du devis (${gap.toFixed(0)} %)`}`;
    out.push({ candidate: c, nameScore, amountOk, amountGapPct: gap, reason });
  }
  const dist = (c: MatchCandidate) =>
    c.date ? Math.abs(Date.parse(c.date) - Date.parse(t.from)) : Number.MAX_SAFE_INTEGER;
  return out.sort(
    (a, b) =>
      Number(b.amountOk) - Number(a.amountOk) ||
      (a.amountGapPct ?? 1e9) - (b.amountGapPct ?? 1e9) ||
      dist(a.candidate) - dist(b.candidate),
  );
}

/**
 * Rattachement automatique : seulement si UNE seule facture du réparateur colle au montant du devis validé.
 * Deux factures possibles ou un montant éloigné : proposées, jamais rattachées sans quelqu'un.
 */
export function autoMatch(scored: readonly ScoredCandidate[]): ScoredCandidate | null {
  const ok = scored.filter((s) => s.amountOk);
  return ok.length === 1 ? ok[0]! : null;
}

/**
 * Même règle pour plusieurs pannes à la fois : une facture qui va à deux pannes (même réparateur, prix proche) n'est
 * rattachée à aucune. Elle reste proposée sur les deux et une personne choisit (C06-082).
 */
export function autoMatches(scored: readonly (readonly ScoredCandidate[])[]): (ScoredCandidate | null)[] {
  const claims = new Map<string, number>();
  for (const list of scored)
    for (const s of list) if (s.amountOk) claims.set(s.candidate.id, (claims.get(s.candidate.id) ?? 0) + 1);
  return scored.map((list) => {
    const best = autoMatch(list);
    return best && claims.get(best.candidate.id) === 1 ? best : null;
  });
}

function minusDays(iso: string, n: number) {
  return new Date(Date.parse(`${iso}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
}

/* ──────────────── Tableau des coûts ──────────────── */

export interface CostLine {
  /** AAAA-MM-JJ. */
  date: string;
  equipmentId: string;
  equipmentName: string;
  repairer: string | null;
  kind: CostKind;
  amountHt: string | null;
  amountTtc: string | null;
  source: "facture" | "intervention";
}

export interface CostBucket {
  totalHt: string;
  count: number;
  ttcOnly: string;
  ttcOnlyCount: number;
}
export interface CostReport {
  year: number;
  months: CostBucket[];
  total: CostBucket;
  byKind: { kind: CostKind; label: string; bucket: CostBucket }[];
  byEquipment: { id: string; name: string; months: string[]; bucket: CostBucket }[];
  byRepairer: { name: string; bucket: CostBucket }[];
}

/** Réparation sous garantie, facture à zéro : 0 € TTC, c'est aussi 0 € HT. Rien ne manque (C06-445). */
export const knownHt = (ht: string | null, ttc: string | null) =>
  ht === null && ttc !== null && new D(ttc).isZero() ? "0.00" : ht;

/** Au moins un montant HT connu : sinon le total « 0,00 € » dirait que rien n'a été dépensé. */
export const htKnown = (b: Pick<CostBucket, "count" | "ttcOnlyCount">) => b.count > b.ttcOnlyCount;

const empty = (): CostBucket => ({ totalHt: "0.00", count: 0, ttcOnly: "0.00", ttcOnlyCount: 0 });
function add(b: CostBucket, l: CostLine) {
  b.count += 1;
  if (l.amountHt !== null) b.totalHt = new D(b.totalHt).plus(new D(l.amountHt)).toFixed(2);
  else if (l.amountTtc !== null) {
    b.ttcOnly = new D(b.ttcOnly).plus(new D(l.amountTtc)).toFixed(2);
    b.ttcOnlyCount += 1;
  }
}

/** Coûts d'une année : par mois, par famille, par équipement (avec le détail mensuel HT) et par réparateur. */
export function buildCostReport(year: number, lines: readonly CostLine[]): CostReport {
  const months = Array.from({ length: 12 }, empty);
  const total = empty();
  const kinds = new Map<CostKind, CostBucket>(COST_KINDS.map((k) => [k.code, empty()]));
  const eqs = new Map<string, { id: string; name: string; months: CostBucket[]; bucket: CostBucket }>();
  const reps = new Map<string, { name: string; bucket: CostBucket }>();
  for (const l of lines) {
    if (Number(l.date.slice(0, 4)) !== year) continue;
    const m = Number(l.date.slice(5, 7)) - 1;
    add(months[m]!, l);
    add(total, l);
    add(kinds.get(l.kind)!, l);
    const e = eqs.get(l.equipmentId) ?? {
      id: l.equipmentId,
      name: l.equipmentName,
      months: Array.from({ length: 12 }, empty),
      bucket: empty(),
    };
    add(e.months[m]!, l);
    add(e.bucket, l);
    eqs.set(l.equipmentId, e);
    const rName = l.repairer?.trim() || "Réparateur non renseigné";
    const key = cleNom(rName) || rName;
    const r = reps.get(key) ?? { name: rName, bucket: empty() };
    add(r.bucket, l);
    reps.set(key, r);
  }
  const byTotal = (a: { bucket: CostBucket }, b: { bucket: CostBucket }) =>
    new D(b.bucket.totalHt).comparedTo(new D(a.bucket.totalHt)) || b.bucket.count - a.bucket.count;
  return {
    year,
    months,
    total,
    byKind: COST_KINDS.map((k) => ({ kind: k.code, label: k.label, bucket: kinds.get(k.code)! })),
    byEquipment: [...eqs.values()]
      .sort(byTotal)
      .map((e) => ({ id: e.id, name: e.name, months: e.months.map((b) => b.totalHt), bucket: e.bucket })),
    byRepairer: [...reps.values()].sort(byTotal),
  };
}

/** Part du chiffre d'affaires HT (en %, 1 décimale, 2 sous 0,1 %) ; null sans chiffre d'affaires. */
export function shareOfRevenue(costHt: string, revenueHt: string | null): string | null {
  if (revenueHt === null || new D(revenueHt).lte(0)) return null;
  const part = new D(costHt).times(100).div(new D(revenueHt));
  // Petite part : deux décimales, sinon une vraie dépense s'afficherait « 0,0 % ».
  return part.gt(0) && part.lt("0.1") ? part.toDecimalPlaces(2).toFixed(2) : part.toDecimalPlaces(1).toFixed(1);
}

/**
 * Une porte, une ampoule ou une fuite n'est pas un équipement : elle se signale sur cette ligne, créée au premier signalement.
 */
export const PREMISES = "locaux";
export const PREMISES_NAME = "Locaux (porte, éclairage, eau)";
export const isPremises = (e: { kind: string; name: string }) => e.kind === "autre" && e.name === PREMISES_NAME;

interface Totals {
  amountHt: string | null;
  amountTtc: string | null;
}
/**
 * Ce que le PDF joint dit des montants affichés : lus dedans, différents de la saisie, ou rien s'il n'en donnait pas. L'écran
 * disait « montants lus dans le PDF » même pour des montants saisis à la main (C05-107).
 */
export function pdfAmounts(kept: Totals, read: unknown): "lus" | { ht: string | null; ttc: string | null } | null {
  const r = (read ?? {}) as { totalHt?: string | null; totalTtc?: string | null };
  const pairs = [
    [kept.amountHt, r.totalHt],
    [kept.amountTtc, r.totalTtc],
  ].filter((x): x is [string, string] => !!x[0] && !!x[1]);
  if (!pairs.length) return null;
  return pairs.every(([a, b]) => toDecimal(a, "Montant").eq(toDecimal(b, "Montant")))
    ? "lus"
    : { ht: r.totalHt ?? null, ttc: r.totalTtc ?? null };
}

type Suivi = { status: string; retired: boolean; reportedAt: Date; resolvedAt: Date | null };
/** Date qui classe une panne passée : sa réparation, sinon son signalement. */
export const lastDate = (i: Suivi) => (i.status === "resolu" && i.resolvedAt ? i.resolvedAt : i.reportedAt).getTime();
/**
 * Où en est une panne, avec sa vraie date. « Réparée · le … » donnait la date du signalement : une panne réparée trois
 * semaines après semblait l'avoir été le jour même (C06-438).
 */
export function issueLine(i: Suivi, date: (d: Date) => string, taken?: string) {
  if (i.status === "resolu") return i.resolvedAt ? `Réparée le ${date(i.resolvedAt)}` : "Réparée";
  const when = `signalée le ${date(i.reportedAt)}`;
  if (i.retired) return `Équipement retiré · ${when}`;
  if (i.status === "en_cours") return `Prise en charge${taken ? ` par ${taken}` : ""} · ${when}`;
  return `S${when.slice(1)}`;
}
