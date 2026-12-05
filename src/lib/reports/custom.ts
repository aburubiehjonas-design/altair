/**
 * Rapports personnalisables (cahier des charges §11 : indicateurs choisis, ordre, aperçu, rapports différents par public,
 * confidentialité des informations financières) et envoi déclenché par un seuil. Règles REPORT-CUSTOM-001 à 003.
 *
 * - REPORT-CUSTOM-001 : un rapport personnalisé garde seulement les indicateurs choisis, dans l'ordre choisi ; les sections
 *   suivent l'ordre de leur premier indicateur. Aucun choix = rapport complet.
 * - REPORT-CUSTOM-002 : le public visé filtre en plus, quel que soit le choix : « equipe » (serveurs) et « cuisine » ne
 *   reçoivent jamais de résultat, de charges ni de trésorerie. Le rapport reste établi avec les droits du créateur.
 * - REPORT-CUSTOM-003 : condition d'envoi « indicateur < ou > valeur » sur la valeur brute (décimale) ; donnée manquante =
 *   condition non remplie (pas d'envoi, journalisé).
 */
import { D } from "@/lib/finance/decimal";

export interface ReportIndicator { key: string; label: string; section: string; /** Donnée financière confidentielle. */ sensitive: boolean; /** Utilisable dans une condition d'envoi (valeur chiffrée). */ numeric: boolean; unit?: "EUR" | "percent" | "count" }

export const REPORT_INDICATORS: readonly ReportIndicator[] = [
  { key: "revenueHt", label: "Chiffre d'affaires HT", section: "resultat", sensitive: false, numeric: true, unit: "EUR" },
  { key: "revenueTtc", label: "Chiffre d'affaires TTC", section: "resultat", sensitive: false, numeric: true, unit: "EUR" },
  { key: "covers", label: "Couverts", section: "resultat", sensitive: false, numeric: true, unit: "count" },
  { key: "averageTicketTtc", label: "Ticket moyen TTC", section: "resultat", sensitive: false, numeric: true, unit: "EUR" },
  { key: "foodCostRatio", label: "Food cost (%)", section: "resultat", sensitive: true, numeric: true, unit: "percent" },
  { key: "laborCostRatio", label: "Masse salariale / CA (%)", section: "resultat", sensitive: true, numeric: true, unit: "percent" },
  { key: "primeCostRatio", label: "Prime cost (%)", section: "resultat", sensitive: true, numeric: true, unit: "percent" },
  { key: "chargesHt", label: "Charges HT", section: "resultat", sensitive: true, numeric: true, unit: "EUR" },
  { key: "operatingResult", label: "Résultat estimé", section: "resultat", sensitive: true, numeric: true, unit: "EUR" },
  { key: "operatingMargin", label: "Marge opérationnelle (%)", section: "resultat", sensitive: true, numeric: true, unit: "percent" },
  { key: "charges_categories", label: "Charges par catégorie (tableau)", section: "resultat", sensitive: true, numeric: false },
  { key: "tresorerie", label: "Trésorerie (solde et 30 jours)", section: "tresorerie", sensitive: true, numeric: false },
  { key: "devis", label: "Devis envoyés et acceptés", section: "devis", sensitive: false, numeric: false },
  { key: "echeances", label: "Échéances de documents", section: "echeances", sensitive: false, numeric: false },
  { key: "challenges", label: "Challenges des serveurs", section: "challenges", sensitive: false, numeric: false },
];
export const isReportIndicator = (k: string) => REPORT_INDICATORS.some((i) => i.key === k);

export const REPORT_AUDIENCES = [
  { code: "proprietaire", label: "Propriétaire et associés", allowed: null as readonly string[] | null },
  { code: "direction", label: "Directeur", allowed: null },
  { code: "comptable", label: "Comptable", allowed: null },
  { code: "equipe", label: "Responsables de salle et serveurs", allowed: ["revenueHt", "revenueTtc", "covers", "averageTicketTtc", "devis", "challenges"] },
  { code: "cuisine", label: "Cuisine", allowed: ["covers", "foodCostRatio", "echeances"] },
] as const;
export type ReportAudience = (typeof REPORT_AUDIENCES)[number]["code"];
export const isReportAudience = (v: string): v is ReportAudience => REPORT_AUDIENCES.some((a) => a.code === v);

/** Indicateurs proposés par défaut pour un public. */
export function defaultIndicators(audience: ReportAudience | null): string[] {
  const a = REPORT_AUDIENCES.find((x) => x.code === audience);
  if (a?.allowed) return [...a.allowed];
  if (audience === "comptable") return ["revenueHt", "chargesHt", "operatingResult", "operatingMargin", "charges_categories", "tresorerie", "echeances"];
  return REPORT_INDICATORS.map((i) => i.key);
}

export interface CustomizableLine { key?: string; raw?: string | null }
export interface CustomizableSection<L extends CustomizableLine> { key?: string; title: string; lines: L[]; table?: unknown }

/** Indicateurs effectifs (choix ∩ public), dans l'ordre choisi. */
export function effectiveIndicators(indicators: readonly string[] | null, audience: string | null): string[] {
  const allowed = REPORT_AUDIENCES.find((a) => a.code === audience)?.allowed ?? null;
  const base = indicators?.length ? indicators.filter(isReportIndicator) : REPORT_INDICATORS.map((i) => i.key);
  return [...new Set(base)].filter((k) => !allowed || allowed.includes(k));
}

/** REPORT-CUSTOM-001 et 002 : sections et lignes filtrées et ordonnées. */
export function customizeSections<L extends CustomizableLine, S extends CustomizableSection<L>>(sections: readonly S[], indicators: readonly string[] | null, audience: string | null): S[] {
  if (!indicators?.length && !audience) return [...sections];
  const keep = effectiveIndicators(indicators, audience);
  const pos = (k: string) => keep.indexOf(k);
  const out: { s: S; order: number }[] = [];
  for (const s of sections) {
    const lines = s.lines.filter((l) => l.key && pos(l.key) >= 0).sort((a, b) => pos(a.key!) - pos(b.key!));
    const tableKey = s.key === "resultat" ? "charges_categories" : s.key;
    const keepTable = !!s.table && !!tableKey && pos(tableKey) >= 0;
    const wholeSection = s.key && s.key !== "resultat" && pos(s.key) >= 0;
    if (wholeSection) { out.push({ s, order: pos(s.key!) }); continue; }
    if (!lines.length && !keepTable) continue;
    const order = Math.min(...lines.map((l) => pos(l.key!)), keepTable ? pos(tableKey!) : Number.POSITIVE_INFINITY);
    out.push({ s: { ...s, lines, table: keepTable ? s.table : undefined }, order });
  }
  return out.sort((a, b) => a.order - b.order).map((x) => x.s);
}

export interface SendCondition { indicator: string; op: "lt" | "gt"; value: string }

/** REPORT-CUSTOM-003 : condition remplie ? (valeur brute de la ligne de l'indicateur). */
export function conditionMet<L extends CustomizableLine>(sections: readonly CustomizableSection<L>[], cond: SendCondition | null): { met: boolean; value: string | null } {
  if (!cond) return { met: true, value: null };
  const line = sections.flatMap((s) => s.lines).find((l) => l.key === cond.indicator);
  const raw = line?.raw ?? null;
  if (raw === null) return { met: false, value: null };
  const c = new D(raw).comparedTo(cond.value);
  return { met: cond.op === "lt" ? c < 0 : c > 0, value: raw };
}

export const conditionLabel = (c: SendCondition) => `${REPORT_INDICATORS.find((i) => i.key === c.indicator)?.label ?? c.indicator} ${c.op === "lt" ? "sous" : "au-dessus de"} ${c.value.replace(".", ",")}`;
