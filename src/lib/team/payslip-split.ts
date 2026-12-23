/**
 * Bulletins en un seul dépôt (v0.400) : reconnaître, page par page, à quel salarié appartient chaque page du PDF
 * de paie envoyé par le cabinet comptable. Fonctions pures et testées (aucune base, aucun PDF ici).
 *
 * Ordre de confiance : le numéro de sécurité sociale (NIR) imprimé sur le bulletin, puis le prénom et le nom.
 * Une page sans nom qui suit une page reconnue est proposée comme « suite » du même bulletin (bulletin sur 2 pages),
 * à vérifier. Rien n'est jamais deviné entre deux homonymes : la page reste « à classer ».
 * ALTAIR ne fait pas la paie : il ne lit aucun montant, il range seulement les bulletins.
 */
import { sansAccent } from "@/lib/format/sans-accent";

export interface SplitCandidate {
  id: string;
  firstName: string;
  lastName: string;
  birthName: string;
  /** NIR en clair (13 chiffres, clé facultative), seulement pour la comparaison, jamais affiché ni stocké ici. */
  nir?: string | null;
}

export type PageMatchReason = "nir" | "nom" | "suite" | "homonymes" | "recap" | "aucun" | "illisible";
export interface PageMatch {
  /** Numéro de page (1 = première). */
  page: number;
  employeeId: string | null;
  reason: PageMatchReason;
  /** Premiers mots de la page, pour que la personne reconnaisse la page à classer. */
  excerpt: string;
}

/** Majuscules, sans accents ni ponctuation, espaces simples : « Léa-Marie O'Neil » → « LEA MARIE O NEIL ». */
export function normalizeText(s: string): string {
  return sansAccent(s)
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .trim();
}

const hasWords = (hay: string, words: string) => !!words && ` ${hay} `.includes(` ${words} `);

/** NIR du salarié (13 chiffres significatifs) trouvé dans le texte de la page, espaces et points ignorés. */
export function pageHasNir(pageText: string, nir: string | null | undefined): boolean {
  if (!nir) return false;
  // 13 caractères significatifs (sans la clé) ; la Corse garde « 2A » / « 2B » tels qu'imprimés.
  const core = nir
    .toUpperCase()
    .replace(/[^0-9AB]/g, "")
    .slice(0, 13);
  if (!/^[12378]\d{4}(\d{2}|2A|2B)\d{6}$/.test(core)) return false;
  return pageText
    .toUpperCase()
    .replace(/[\s.\-]+/g, "")
    .includes(core);
}

/** Score de correspondance par le nom : 3 = « PRÉNOM NOM » ou « NOM PRÉNOM » côte à côte, 2 = les deux présents, 0 sinon. */
export function nameScore(normPage: string, c: SplitCandidate): number {
  const first = normalizeText(c.firstName);
  const lasts = [...new Set([normalizeText(c.lastName), normalizeText(c.birthName)].filter(Boolean))];
  if (!first || !lasts.length) return 0;
  let best = 0;
  for (const last of lasts) {
    if (hasWords(normPage, `${first} ${last}`) || hasWords(normPage, `${last} ${first}`)) best = Math.max(best, 3);
    else if (hasWords(normPage, first) && hasWords(normPage, last)) best = Math.max(best, 2);
  }
  return best;
}

/** Pages de synthèse de toute l'équipe (journal de paie, récapitulatif, état des charges) : jamais données à un salarié. */
const RECAP_RE =
  /\b(RECAPITULATIF|RECAP|JOURNAL DE PAIE|LIVRE DE PAIE|ETAT DES CHARGES|TOTAL GENERAL|TOTAUX|CUMULS? EMPLOYEUR|SYNTHESE)\b/;
export const isRecapPage = (normPage: string) => RECAP_RE.test(normPage);

/** La page désigne quelqu'un (civilité ou n° de sécurité sociale) : ce n'est pas une simple suite, on ne la rattache pas d'office. */
export const namesSomeone = (rawPage: string, normPage: string) =>
  /\b(MME|MLLE|MADAME|MONSIEUR|M) [A-Z]/.test(normPage) ||
  /\b[12]\s?\d{2}\s?(0[1-9]|1[0-2]|[2-9]\d)\s?(\d{2}|2A|2B)\s?\d{3}\s?\d{3}\b/i.test(rawPage);

const excerptOf = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, 160);

/** Rattache chaque page à un salarié (ou la laisse à classer), dans l'ordre du PDF. */
export function matchPages(pageTexts: readonly string[], candidates: readonly SplitCandidate[]): PageMatch[] {
  const out: PageMatch[] = [];
  pageTexts.forEach((text, i) => {
    const page = i + 1;
    const excerpt = excerptOf(text);
    const norm = normalizeText(text);
    if (norm.length < 20) {
      out.push({ page, employeeId: null, reason: "illisible", excerpt });
      return;
    }
    const byNir = candidates.filter((c) => pageHasNir(text, c.nir));
    if (byNir.length === 1) {
      out.push({ page, employeeId: byNir[0]!.id, reason: "nir", excerpt });
      return;
    }
    const scored = candidates.map((c) => ({ c, s: nameScore(norm, c) })).filter((x) => x.s > 0);
    const top = Math.max(0, ...scored.map((x) => x.s));
    const best = scored.filter((x) => x.s === top);
    if (best.length === 1) {
      out.push({ page, employeeId: best[0]!.c.id, reason: "nom", excerpt });
      return;
    }
    if (best.length > 1) {
      out.push({ page, employeeId: null, reason: "homonymes", excerpt });
      return;
    }
    if (isRecapPage(norm)) {
      out.push({ page, employeeId: null, reason: "recap", excerpt });
      return;
    }
    const prev = out[out.length - 1];
    if (
      prev?.employeeId &&
      (prev.reason === "nir" || prev.reason === "nom" || prev.reason === "suite") &&
      !namesSomeone(text, norm)
    ) {
      out.push({ page, employeeId: prev.employeeId, reason: "suite", excerpt });
      return;
    }
    out.push({ page, employeeId: null, reason: "aucun", excerpt });
  });
  return out;
}

export const MATCH_REASON_LABEL: Record<PageMatchReason, string> = {
  nir: "N° de sécu",
  nom: "Nom",
  suite: "Suite ? À vérifier",
  homonymes: "Homonymes",
  recap: "Récapitulatif",
  aucun: "Inconnu",
  illisible: "Illisible",
};

const MONTHS = [
  "JANVIER",
  "FEVRIER",
  "MARS",
  "AVRIL",
  "MAI",
  "JUIN",
  "JUILLET",
  "AOUT",
  "SEPTEMBRE",
  "OCTOBRE",
  "NOVEMBRE",
  "DECEMBRE",
];

/**
 * Mois de paie lu dans le texte : « Période du 01/11/2026 au 30/11/2026 », « Période : novembre 2026 », « Paie de 11/2026 ».
 * Renvoie le mois le plus fréquent (AAAA-MM) ou null. La personne le confirme toujours avant de distribuer.
 */
export function detectPeriod(text: string): string | null {
  const norm = normalizeText(text);
  const counts = new Map<string, number>();
  const add = (y: number, m: number, w = 1) => {
    if (y >= 2000 && y <= 2100 && m >= 1 && m <= 12) {
      const k = `${y}-${String(m).padStart(2, "0")}`;
      counts.set(k, (counts.get(k) ?? 0) + w);
    }
  };
  for (const m of text.matchAll(/p[ée]riode\s*(?:du|:)?\s*(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})/gi))
    add(Number(m[3]), Number(m[2]), 3);
  for (const m of norm.matchAll(new RegExp(`\\b(${MONTHS.join("|")}) (\\d{4})\\b`, "g")))
    add(Number(m[2]), MONTHS.indexOf(m[1]!) + 1, 2);
  for (const m of text.matchAll(/(?:p[ée]riode|paie|mois)\s*(?:de|du|:)?\s*(\d{1,2})[\/.\-](\d{4})\b/gi))
    add(Number(m[2]), Number(m[1]), 2);
  if (!counts.size) return null;
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0].localeCompare(a[0]))[0]![0];
}

/** Pages regroupées par salarié, dans l'ordre du PDF ; les pages sans salarié (ou « ignorées ») ne sont pas distribuées. */
export function groupPages(assignments: readonly { page: number; employeeId: string | null }[]): Map<string, number[]> {
  const g = new Map<string, number[]>();
  for (const a of [...assignments].sort((x, y) => x.page - y.page)) {
    if (!a.employeeId) continue;
    g.set(a.employeeId, [...(g.get(a.employeeId) ?? []), a.page]);
  }
  return g;
}

/** « 2026-11 » → « novembre 2026 ». */
export function monthLabel(period: string): string {
  const [y, m] = period.split("-").map(Number);
  return `${["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"][m! - 1]} ${y}`;
}
