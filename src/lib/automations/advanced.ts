/**
 * Éditeur d'automatisations avancé (v0.167, cahier des charges §11 : conditions, délais, validations). Règles AUTO-ADV-001 à 003.
 *
 * - AUTO-ADV-001 (conditions) : une règle peut ne s'appliquer que certains jours (jour de Paris), dans une plage horaire
 *   (heure de Paris, [de, à[ ; une plage « 22:00 → 02:00 » passe minuit) et seulement aux situations dont le titre ou le
 *   détail contient un mot (sans accents ni majuscules). Hors condition : rien n'est signalé, rien n'est retenu.
 * - AUTO-ADV-002 (délai) : une situation n'est signalée que si elle dure depuis au moins N minutes (vue à chaque passe
 *   du planificateur, toutes les 15 minutes) ; disparue avant le délai, elle est oubliée.
 * - AUTO-ADV-003 (validation) : la règle dépose la situation chez la personne chargée de valider (vue avec SES droits) ;
 *   les destinataires ne sont prévenus qu'après sa validation, chacun avec ses propres droits. Refus : motif obligatoire.
 *   Valable pour les règles « prévenir » ; une règle « préparer un brouillon » a déjà sa propre validation humaine.
 */
import { normalizeLabelKey } from "@/lib/finance/sales-metrics";

export interface RuleConditions {
  weekdays?: number[];
  hourFrom?: string;
  hourTo?: string;
  keyword?: string;
}

export class RuleConditionsError extends Error {}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Délais proposés (minutes). */
export const DELAY_CHOICES = [
  { minutes: 0, label: "Tout de suite" },
  { minutes: 15, label: "Après 15 minutes" },
  { minutes: 30, label: "Après 30 minutes" },
  { minutes: 60, label: "Après 1 heure" },
  { minutes: 120, label: "Après 2 heures" },
  { minutes: 240, label: "Après 4 heures" },
  { minutes: 1440, label: "Après 1 jour" },
] as const;
export const MAX_DELAY_MINUTES = 10_080;

/** Lecture et contrôle des conditions saisies ; vide = toujours. */
export function parseConditions(
  raw: { weekdays?: unknown; hourFrom?: unknown; hourTo?: unknown; keyword?: unknown } | null | undefined,
): RuleConditions {
  const out: RuleConditions = {};
  if (!raw) return out;
  const days = (
    Array.isArray(raw.weekdays) ? raw.weekdays : raw.weekdays == null || raw.weekdays === "" ? [] : [raw.weekdays]
  ).map((x) => Number(x));
  if (days.some((d) => !Number.isInteger(d) || d < 1 || d > 7))
    throw new RuleConditionsError("Jour de la semaine invalide.");
  const uniq = [...new Set(days)].sort((a, b) => a - b);
  if (uniq.length && uniq.length < 7) out.weekdays = uniq;
  const from = typeof raw.hourFrom === "string" ? raw.hourFrom.trim() : "",
    to = typeof raw.hourTo === "string" ? raw.hourTo.trim() : "";
  if (from || to) {
    if (!HHMM.test(from) || !HHMM.test(to))
      throw new RuleConditionsError("Plage horaire : indiquez une heure de début et de fin (HH:MM).");
    if (from === to) throw new RuleConditionsError("Plage horaire : le début et la fin sont identiques.");
    out.hourFrom = from;
    out.hourTo = to;
  }
  const kw = typeof raw.keyword === "string" ? raw.keyword.trim() : "";
  if (kw) {
    if (kw.length > 60) throw new RuleConditionsError("Mot-clé : 60 caractères au plus.");
    out.keyword = kw;
  }
  return out;
}

export function parseDelay(v: unknown): number {
  const n = v === null || v === undefined || v === "" ? 0 : Number(v);
  if (!Number.isInteger(n) || n < 0 || n > MAX_DELAY_MINUTES)
    throw new RuleConditionsError("Délai invalide (0 à 7 jours).");
  return n;
}

/** AUTO-ADV-001 : la règle s'applique-t-elle maintenant ? (jour ISO 1 = lundi, heure de Paris « HH:MM »). */
export function conditionsAllowNow(c: RuleConditions, isoWeekday: number, hhmm: string): boolean {
  if (c.weekdays?.length && !c.weekdays.includes(isoWeekday)) return false;
  if (c.hourFrom && c.hourTo) {
    const inside =
      c.hourFrom < c.hourTo ? hhmm >= c.hourFrom && hhmm < c.hourTo : hhmm >= c.hourFrom || hhmm < c.hourTo;
    if (!inside) return false;
  }
  return true;
}

/** AUTO-ADV-001 : filtre par mot-clé (titre ou détail, sans accents ni majuscules). */
export function keywordMatches(c: RuleConditions, s: { title: string; detail?: string | null }): boolean {
  if (!c.keyword) return true;
  const k = keywordKey(c.keyword);
  if (!k) return true;
  const text = keywordKey(`${s.title} ${s.detail ?? ""}`);
  // Ancien mot des titres d'alerte (v0.186 : « check-list » devient « liste de contrôle ») : remplacé dans le mot-clé,
  // pour qu'une règle enregistrée avant continue de se déclencher. Un mot partiel (« check ») ne retrouve pas le nouveau.
  return text.includes(k) || text.includes(k.replace(/\bcheck ?list\b/g, "liste de controle"));
}

/**
 * Forme comparée du mot-clé et du texte, des deux côtés à l'identique : sans accents ni majuscules, « (s) » retiré et
 * pluriels ramenés au singulier (« panne(s) bloquante(s) », « listes de contrôle » et « liste de contrôle » se valent).
 */
function keywordKey(x: string): string {
  return normalizeLabelKey(x.replace(/\(s\)/gi, "")).replace(/([a-z]{3,})s\b/g, "$1");
}

/** AUTO-ADV-002 : la situation vue pour la première fois à `firstSeen` a-t-elle assez duré ? */
export const delayElapsed = (firstSeen: Date, now: Date, delayMinutes: number) =>
  delayMinutes <= 0 || now.getTime() - firstSeen.getTime() >= delayMinutes * 60_000;

const DAY_SHORT = ["", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam.", "dim."];
export const RULE_WEEKDAYS = DAY_SHORT.slice(1).map((short, i) => ({ n: i + 1, short }));

/** Résumé lisible : « lun. mar. · 11:00 à 15:00 · contient « bière » · après 30 min · validé par Julie ». */
export function advancedSummary(
  r: { conditions?: RuleConditions | null; delayMinutes?: number | null },
  approverName?: string | null,
): string[] {
  const c = r.conditions ?? {};
  const out: string[] = [];
  if (c.weekdays?.length) out.push(c.weekdays.map((d) => DAY_SHORT[d]).join(" "));
  if (c.hourFrom && c.hourTo) out.push(`de ${c.hourFrom} à ${c.hourTo}`);
  if (c.keyword) out.push(`contient « ${c.keyword} »`);
  if (r.delayMinutes)
    out.push(
      DELAY_CHOICES.find((d) => d.minutes === r.delayMinutes)?.label.toLowerCase() ?? `après ${r.delayMinutes} min`,
    );
  if (approverName) out.push(`validé par ${approverName} avant envoi`);
  return out;
}
