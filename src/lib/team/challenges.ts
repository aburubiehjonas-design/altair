/**
 * Challenges commerciaux des serveurs (cahier des charges §12), règles SALES-CHALLENGE-001 à 003.
 *
 * - SALES-CHALLENGE-001 : une ligne de vente compte pour un challenge si elle est attribuée à un serveur, dans la période et
 *   l'établissement du challenge, et si son produit contient un des mots-clés (mots entiers, pluriel accepté), ou si sa catégorie contient une des familles
 *   (comparaison sans accents ni majuscules). Sans mot-clé ni famille : toutes les ventes du serveur.
 * - SALES-CHALLENGE-002 : score selon l'indicateur : quantité vendue (une ligne sans quantité compte 1, signalé),
 *   CA HT, ou CA HT par heure travaillée (heures validées, pointées, sinon planifiées ; sans heures : « Donnée manquante »,
 *   classé après les autres). Classement décroissant, ex æquo au même rang.
 * - SALES-CHALLENGE-003 : objectif collectif = somme des scores (quantité ou CA) comparée à l'objectif. Les récompenses sont
 *   affichées telles que saisies ; leur traitement social et fiscal est à valider par l'expert-comptable (jamais versé en paie
 *   par ALTAIR).
 * Décimal partout, aucune valeur inventée.
 */
import { D, toDecimal } from "@/lib/finance/decimal";
import { Money } from "@/lib/finance/money";
import { normalizeLabelKey } from "@/lib/finance/sales-metrics";
import { formatEUR } from "@/lib/finance/money";

export const CHALLENGE_METRICS = [
  { code: "quantite", label: "Quantité vendue", unit: "count" },
  { code: "ca_ht", label: "Chiffre d'affaires HT", unit: "EUR" },
  { code: "ca_heure", label: "CA HT par heure travaillée", unit: "EUR" },
  { code: "ticket_moyen", label: "Ticket moyen HT", unit: "EUR" },
] as const;
export type ChallengeMetric = (typeof CHALLENGE_METRICS)[number]["code"];
export const isChallengeMetric = (v: string): v is ChallengeMetric => CHALLENGE_METRICS.some((m) => m.code === v);

/** Modèles proposés (mots-clés et familles modifiables à la création). */
export const CHALLENGE_PRESETS = [
  { code: "doubles", label: "Challenge des doubles", metric: "quantite", keywords: ["double"], categories: [] },
  { code: "desserts", label: "Challenge des desserts", metric: "quantite", keywords: [], categories: ["dessert"] },
  { code: "aperitifs", label: "Challenge des apéritifs", metric: "quantite", keywords: ["apéritif", "aperitif", "spritz", "kir", "pastis", "cocktail", "coupe de champagne"], categories: ["apéritif", "aperitif"] },
  { code: "digestifs", label: "Challenge des digestifs", metric: "quantite", keywords: ["digestif", "cognac", "armagnac", "calvados", "limoncello", "get 27", "poire williams", "whisky"], categories: ["digestif"] },
  { code: "vins", label: "Challenge des vins", metric: "ca_ht", keywords: ["vin", "verre de", "bouteille", "magnum", "pichet"], categories: ["vin"] },
  { code: "ca", label: "Meilleur vendeur (CA)", metric: "ca_ht", keywords: [], categories: [] },
  { code: "ca_heure", label: "Meilleur CA par heure", metric: "ca_heure", keywords: [], categories: [] },
  // V2 §12 (v0.188).
  { code: "cocktails", label: "Challenge des cocktails", metric: "quantite", keywords: ["cocktail", "mojito", "spritz", "margarita", "negroni", "pina colada", "cosmopolitan", "moscow mule"], categories: ["cocktail"] },
  { code: "champagne", label: "Challenge du champagne", metric: "quantite", keywords: ["champagne", "coupe de champagne"], categories: ["champagne"] },
  { code: "bouteilles", label: "Challenge des bouteilles de vin", metric: "quantite", keywords: ["bouteille", "magnum"], categories: [] },
  { code: "cafe_gourmand", label: "Challenge des cafés gourmands", metric: "quantite", keywords: ["café gourmand", "cafe gourmand", "thé gourmand", "the gourmand"], categories: [] },
  { code: "plat_du_jour", label: "Challenge du plat du jour", metric: "quantite", keywords: ["plat du jour", "suggestion du jour"], categories: [] },
  { code: "produit_phare", label: "Challenge du produit phare", metric: "quantite", keywords: [], categories: [] },
  { code: "ticket_moyen", label: "Meilleur ticket moyen", metric: "ticket_moyen", keywords: [], categories: [] },
  { code: "perso", label: "Challenge personnalisé", metric: "quantite", keywords: [], categories: [] },
] as const;
export type ChallengePreset = (typeof CHALLENGE_PRESETS)[number]["code"];
/** Illustration d'un challenge dans l'application des salariés (V2 §12). */
export const CHALLENGE_ILLUSTRATION: Record<string, string> = {
  doubles: "✌️", desserts: "🍰", aperitifs: "🥂", digestifs: "🥃", vins: "🍷", ca: "🏆", ca_heure: "⏱️", cocktails: "🍸", champagne: "🍾", bouteilles: "🍷",
  cafe_gourmand: "☕", plat_du_jour: "🍽️", produit_phare: "⭐", ticket_moyen: "🧾", perso: "🎯",
};
export const challengeIllustration = (preset: string) => CHALLENGE_ILLUSTRATION[preset] ?? "🎯";
export const isChallengePreset = (v: string): v is ChallengePreset => CHALLENGE_PRESETS.some((p) => p.code === v);

/**
 * Ligne de vente, ou groupe de lignes agrégé en base : `lines` lignes au total dont `withoutQuantity` sans quantité,
 * `quantity` = somme des quantités renseignées (null si aucune). Sans ces champs : une seule ligne.
 */
export interface ChallengeLine { establishmentId: string; businessDate: string; serverName: string | null; product: string | null; category: string | null; quantity: string | null; amountHt: string; lines?: number; withoutQuantity?: number; /** Tickets distincts du serveur (indicateur « ticket moyen »). */ tickets?: number }
export interface ChallengeServer { serverKey: string; label: string; employeeId: string | null; employeeName: string | null; /** Minutes travaillées sur la période, null si inconnues. */ minutes: number | null }
export interface ChallengeDef { establishmentId: string; metric: ChallengeMetric; keywords: string[]; categories: string[]; fromDay: string; toDay: string; rewards: { rank: number; label: string }[]; targetValue: string | null }

export interface ChallengeRow {
  serverKey: string; label: string; employeeId: string | null; employeeName: string | null;
  rank: number | null; score: string | null; quantity: string; ht: string; minutes: number | null; lines: number; linesWithoutQuantity: number;
  reward: string | null;
}
export interface ChallengeBoard { rows: ChallengeRow[]; total: string | null; targetValue: string | null; progressPct: string | null; matchedLines: number; warnings: string[] }

const norm = (s: string) => normalizeLabelKey(s);

export function lineMatches(def: Pick<ChallengeDef, "keywords" | "categories">, l: Pick<ChallengeLine, "product" | "category">): boolean {
  const kws = def.keywords.map(norm).filter(Boolean), cats = def.categories.map(norm).filter(Boolean);
  if (!kws.length && !cats.length) return true;
  const product = l.product ? ` ${norm(l.product)} ` : "";
  const category = l.category ? norm(l.category) : "";
  // Mots entiers (« vin » ne compte pas « vinaigrette »), pluriel en « s » ou « x » accepté.
  return kws.some((k) => product.includes(` ${k} `) || product.includes(` ${k}s `) || product.includes(` ${k}x `)) || cats.some((c) => category.includes(c));
}

/** Classement d'un challenge à partir des lignes de vente et des serveurs reliés. */
export function computeChallenge(def: ChallengeDef, lines: readonly ChallengeLine[], servers: readonly ChallengeServer[]): ChallengeBoard {
  const warnings: string[] = [];
  const byKey = new Map(servers.map((s) => [s.serverKey, s]));
  const acc = new Map<string, { label: string; qty: D; ht: D; lines: number; noQty: number; tickets: number }>();
  let matched = 0;
  for (const l of lines) {
    if (l.establishmentId !== def.establishmentId || l.businessDate < def.fromDay || l.businessDate > def.toDay) continue;
    const label = l.serverName?.trim();
    if (!label || !lineMatches(def, l)) continue;
    const n = l.lines ?? 1, nq = l.withoutQuantity ?? (l.quantity === null ? 1 : 0);
    matched += n;
    const key = norm(label);
    const a = acc.get(key) ?? { label, qty: new D(0), ht: new D(0), lines: 0, noQty: 0, tickets: 0 };
    a.tickets += l.tickets ?? 0;
    if (l.quantity !== null) a.qty = a.qty.plus(toDecimal(l.quantity, "Quantité"));
    a.qty = a.qty.plus(nq);
    a.noQty += nq;
    a.ht = a.ht.plus(toDecimal(l.amountHt, "CA HT"));
    a.lines += n;
    acc.set(key, a);
  }
  const rows: ChallengeRow[] = [...acc.entries()].map(([key, a]) => {
    const s = byKey.get(key);
    const minutes = s?.minutes ?? null;
    let score: D | null;
    if (def.metric === "quantite") score = a.qty;
    else if (def.metric === "ca_ht") score = a.ht;
    else if (def.metric === "ticket_moyen") score = a.tickets > 0 ? a.ht.div(a.tickets) : null;
    else score = minutes && minutes > 0 ? a.ht.div(minutes).times(60) : null;
    return {
      serverKey: key, label: s?.label ?? a.label, employeeId: s?.employeeId ?? null, employeeName: s?.employeeName ?? null,
      rank: null, score: score === null ? null : def.metric === "quantite" ? score.toDecimalPlaces(3).toFixed() : Money.of(score).round().toFixed(),
      quantity: a.qty.toDecimalPlaces(3).toFixed(), ht: Money.of(a.ht).round().toFixed(), minutes, lines: a.lines, linesWithoutQuantity: a.noQty, reward: null,
    };
  });
  rows.sort((x, y) => {
    if (x.score === null || y.score === null) return x.score === null ? (y.score === null ? x.label.localeCompare(y.label) : 1) : -1;
    const c = new D(y.score).comparedTo(x.score);
    return c !== 0 ? c : x.label.localeCompare(y.label);
  });
  let rank = 0, prev: string | null = null;
  rows.forEach((r, i) => {
    if (r.score === null) return;
    if (r.score !== prev) rank = i + 1;
    prev = r.score;
    r.rank = rank;
    r.reward = def.rewards.find((w) => w.rank === rank)?.label ?? null;
  });
  const noQty = rows.reduce((n, r) => n + r.linesWithoutQuantity, 0);
  if (def.metric === "quantite" && noQty) warnings.push(`${noQty} ligne(s) sans quantité comptée(s) pour 1 (format de ventes v1 ou colonne quantité vide).`);
  if (def.metric === "ca_heure" && rows.some((r) => r.score === null)) warnings.push("Serveur(s) sans heures connues : reliez le nom de caisse au salarié dans Ventes › Serveurs et posez le planning.");
  if (rows.some((r) => !r.employeeId)) warnings.push("Nom(s) de caisse non relié(s) à un salarié : ils apparaissent sous le nom de la caisse.");
  if (!matched) warnings.push("Aucune vente attribuée à un serveur ne correspond encore à ce challenge (ventes importées avec la colonne serveur, format v2).");
  if (def.metric === "ticket_moyen" && rows.some((r) => r.score === null)) warnings.push("Serveur(s) sans numéro de ticket : ticket moyen non calculable (« Donnée manquante »).");
  const total = def.metric === "ca_heure" || def.metric === "ticket_moyen" || !rows.length ? null
    : def.metric === "quantite" ? rows.reduce((a, r) => a.plus(r.quantity), new D(0)).toDecimalPlaces(3).toFixed() : Money.sum(rows.map((r) => Money.of(r.ht))).toFixed();
  const progressPct = total !== null && def.targetValue !== null && new D(def.targetValue).gt(0) ? new D(total).div(def.targetValue).times(100).toDecimalPlaces(1, D.ROUND_HALF_UP).toFixed(1) : null;
  return { rows, total, targetValue: def.targetValue, progressPct, matchedLines: matched, warnings };
}

export type ChallengeState = "a_venir" | "en_cours" | "termine";
export const challengeState = (c: { fromDay: string; toDay: string }, today: string): ChallengeState => (today < c.fromDay ? "a_venir" : today > c.toDay ? "termine" : "en_cours");

/** Score affiché : quantité, montant ou montant par heure ; « Donnée manquante » sinon. */
export const scoreText = (metric: string, v: string | null) => (v === null ? "Donnée manquante" : metric === "quantite" ? Number(v).toLocaleString("fr-FR") : `${formatEUR(Money.of(v))}${metric === "ca_heure" ? " / h" : ""}`);

/** Sous-périodes d'un challenge en cours pour les classements du jour, de la semaine et du mois (bornées par le challenge). */
export function rankingWindows(c: { fromDay: string; toDay: string }, today: string): { key: "jour" | "semaine" | "mois"; label: string; from: string; to: string }[] {
  const end = today < c.toDay ? today : c.toDay;
  if (end < c.fromDay) return [];
  const t = new Date(`${end}T12:00:00Z`);
  const monday = new Date(t); monday.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const clamp = (from: string) => (from < c.fromDay ? c.fromDay : from);
  return [
    { key: "jour", label: end === today ? "Aujourd'hui" : "Dernier jour", from: end, to: end },
    { key: "semaine", label: "Cette semaine", from: clamp(iso(monday)), to: end },
    { key: "mois", label: "Ce mois-ci", from: clamp(`${end.slice(0, 7)}-01`), to: end },
  ];
}

/** Temps restant d'un challenge (« 3 jours », « dernier jour », « terminé »), la fin étant incluse. */
export function timeLeft(toDay: string, today: string): string {
  if (today > toDay) return "Terminé";
  const days = Math.round((Date.parse(`${toDay}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  return days === 0 ? "Dernier jour" : `${days + 1} jours restants`;
}
