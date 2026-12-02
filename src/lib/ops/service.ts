/**
 * Service du jour (v0.127) : règles pures, sans base de données.
 * - Attribution automatique depuis le planning : qui ouvre, qui ferme, qui est de service dans une équipe.
 * - Comptage de caisse en décimal (jamais de flottant) : billets et pièces, écart avec les espèces encaissées (pas de fond de caisse).
 * - Libellés du cahier de liaison et du registre des incidents.
 */
import { Money, toDecimal } from "@/lib/finance";

/* ──────────────── Moments du service ──────────────── */

export const SERVICE_MOMENTS = [
  { code: "ouverture", label: "Ouverture" },
  { code: "service", label: "Pendant le service" },
  { code: "fermeture", label: "Fermeture" },
] as const;
export type ServiceMoment = (typeof SERVICE_MOMENTS)[number]["code"];
export const momentLabel = (m: string | null | undefined) => SERVICE_MOMENTS.find((x) => x.code === m)?.label ?? "Dans la journée";
export const isMoment = (v: unknown): v is ServiceMoment => SERVICE_MOMENTS.some((m) => m.code === v);

/* ──────────────── Attribution depuis le planning ──────────────── */

/** Shift du jour d'une personne (planning) : heures « HH:MM », fin ≤ début = après minuit. */
export interface DutyShift {
  employeeId: string;
  userId: string | null;
  name: string;
  team: string;
  startTime: string;
  endTime: string;
  tag: string | null;
}

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
/** Début et fin en minutes depuis minuit le jour du shift (la fin peut dépasser 24 h). */
export function shiftSpan(s: Pick<DutyShift, "startTime" | "endTime">) {
  const start = minutes(s.startTime);
  let end = minutes(s.endTime);
  if (end <= start) end += 24 * 60;
  return { start, end };
}
const sameTeam = (a: string, b: string) => a.trim().toLocaleLowerCase("fr") === b.trim().toLocaleLowerCase("fr");

/**
 * Personnes à qui revient une liste de contrôle ou une tâche un jour donné, d'après le planning :
 * - ouverture : celles qui commencent le plus tôt (dans l'équipe visée, ou toute l'équipe) ;
 * - fermeture : celles qui finissent le plus tard ;
 * - service (ou sans moment) : toutes celles de l'équipe ce jour-là, ou seulement celles présentes à l'heure limite si elle est fixée.
 * Une personne n'apparaît qu'une fois (deux shifts le même jour = une seule ligne). Liste vide = personne au planning.
 */
export function dutyFor(shifts: readonly DutyShift[], rule: { moment: ServiceMoment | null; team: string | null; dueTime?: string | null }): DutyShift[] {
  const pool = shifts.filter((s) => !rule.team || sameTeam(s.team, rule.team));
  if (!pool.length) return [];
  let picked: DutyShift[];
  if (rule.moment === "ouverture") {
    const first = Math.min(...pool.map((s) => shiftSpan(s).start));
    picked = pool.filter((s) => shiftSpan(s).start === first);
  } else if (rule.moment === "fermeture") {
    const last = Math.max(...pool.map((s) => shiftSpan(s).end));
    picked = pool.filter((s) => shiftSpan(s).end === last);
  } else if (rule.dueTime) {
    const due = minutes(rule.dueTime);
    const present = pool.filter((s) => { const { start, end } = shiftSpan(s); return start <= due && due <= end; });
    picked = present.length ? present : pool;
  } else picked = pool;
  const seen = new Set<string>();
  return picked.filter((s) => (seen.has(s.employeeId) ? false : (seen.add(s.employeeId), true))).sort((a, b) => a.name.localeCompare(b.name, "fr"));
}

/** Libellé court d'une attribution : « Léa, Marc » ou « Cuisine : personne au planning ». */
export function dutyLabel(people: readonly Pick<DutyShift, "name">[], team: string | null) {
  if (people.length) return people.map((p) => p.name).join(", ");
  return team ? `${team} : personne au planning` : "Personne au planning";
}

/* ──────────────── Caisse ──────────────── */

/** Billets et pièces en euros, du plus grand au plus petit. Les valeurs sont des chaînes décimales. */
export const CASH_DENOMINATIONS = [
  { code: "500", label: "500 €", kind: "billet" }, { code: "200", label: "200 €", kind: "billet" }, { code: "100", label: "100 €", kind: "billet" },
  { code: "50", label: "50 €", kind: "billet" }, { code: "20", label: "20 €", kind: "billet" }, { code: "10", label: "10 €", kind: "billet" }, { code: "5", label: "5 €", kind: "billet" },
  { code: "2", label: "2 €", kind: "piece" }, { code: "1", label: "1 €", kind: "piece" }, { code: "0.50", label: "50 c", kind: "piece" }, { code: "0.20", label: "20 c", kind: "piece" },
  { code: "0.10", label: "10 c", kind: "piece" }, { code: "0.05", label: "5 c", kind: "piece" }, { code: "0.02", label: "2 c", kind: "piece" }, { code: "0.01", label: "1 c", kind: "piece" },
] as const;
const DENOM_CODES = new Set<string>(CASH_DENOMINATIONS.map((d) => d.code));
export const MAX_PIECES = 100_000;

/** Total compté : Σ nombre × valeur, en décimal exact. Valeurs inconnues ou nombres invalides refusés. */
export function cashTotal(counts: Readonly<Record<string, number>>): Money {
  let total = Money.zero();
  for (const [code, n] of Object.entries(counts)) {
    if (!DENOM_CODES.has(code)) throw new RangeError(`Valeur inconnue : ${code}`);
    if (!Number.isSafeInteger(n) || n < 0 || n > MAX_PIECES) throw new RangeError(`Nombre invalide pour ${code} €`);
    if (n) total = total.add(Money.of(code).mul(n));
  }
  return total;
}

/** Montant saisi à la française (« 150 », « 150,50 ») → chaîne décimale à 2 chiffres ; vide → null. Jamais de flottant. */
export function parseEuro(input: string | null | undefined, label: string): string | null {
  const s = (input ?? "").replace(/[\s €  ]/g, "").replace(",", ".");
  if (!s) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(s)) throw new RangeError(`${label} : montant invalide (ex. 150,00)`);
  return toDecimal(s, label).toDecimalPlaces(2).toFixed(2);
}

/** Mode de paiement « espèces » dans les ventes importées (libellés libres de la caisse). */
export const isCashMethod = (label: string) => /esp[eè]ce|cash|liquide|num[eé]raire/i.test(label);

export const CASH_WITHDRAWAL_KINDS = [
  { code: "fournisseur", label: "Fournisseur payé en espèces" },
  { code: "banque", label: "Dépôt en banque" },
  { code: "pourboires", label: "Pourboires reversés" },
  { code: "avance", label: "Avance ou achat de dépannage" },
  { code: "autre", label: "Autre sortie" },
] as const;
export type CashWithdrawalKind = (typeof CASH_WITHDRAWAL_KINDS)[number]["code"];
export const withdrawalKindLabel = (code: string) => CASH_WITHDRAWAL_KINDS.find((k) => k.code === code)?.label ?? code;

/**
 * Écart de caisse (pas de fond de caisse : la caisse part de zéro chaque jour) :
 * attendu = espèces encaissées − sorties d'espèces du jour ; écart = compté − attendu.
 * Sans espèces encaissées connues, l'attendu est inconnu : null (« Donnée manquante »), jamais 0.
 */
export function cashGap(counted: Money, cashSales: Money | null, withdrawals: Money = Money.zero()) {
  if (cashSales === null) return { expected: null, gap: null };
  const expected = cashSales.sub(withdrawals);
  return { expected, gap: counted.sub(expected) };
}

/* ──────────────── Caisses des serveurs (fermeture) ──────────────── */

/** Catégories de la caisse d'un serveur à la fermeture (demande du porteur : groupe, CB, espèces, total). */
export const TILL_BUCKETS = [
  { code: "groupe", label: "Groupe" },
  { code: "cb", label: "CB" },
  { code: "especes", label: "Espèces" },
  { code: "autre", label: "Autres" },
] as const;
export type TillBucket = (typeof TILL_BUCKETS)[number]["code"];

/** Range un mode de paiement de la caisse (libellé libre) dans une catégorie. */
export function tillBucket(method: string | null | undefined): TillBucket {
  const m = (method ?? "").trim();
  if (!m) return "autre";
  if (/groupe|group/i.test(m)) return "groupe";
  if (isCashMethod(m)) return "especes";
  if (/\b(cb|carte|card|visa|master ?card|mastercard|amex|american express|tpe|sans contact|contactless|cbsc|cb sc)\b/i.test(m)) return "cb";
  return "autre";
}

export type TillAmounts = Record<TillBucket, Money>;
export const emptyTill = (): TillAmounts => ({ groupe: Money.zero(), cb: Money.zero(), especes: Money.zero(), autre: Money.zero() });
export const tillTotal = (a: TillAmounts) => Money.sum(TILL_BUCKETS.map((b) => a[b.code]));

/** Additionne des paiements { serveur, mode, montant } par serveur et par catégorie (montants en décimal exact). */
export function tillsByWaiter(payments: readonly { waiter: string; method: string | null; amount: Money }[]) {
  const out = new Map<string, TillAmounts>();
  for (const p of payments) {
    const a = out.get(p.waiter) ?? emptyTill();
    const b = tillBucket(p.method);
    a[b] = a[b].add(p.amount);
    out.set(p.waiter, a);
  }
  return out;
}

/** Récapitulatif de la clôture : somme de toutes les caisses des serveurs, catégorie par catégorie, et total. */
export function tillRecap(tills: readonly TillAmounts[]) {
  const sum = emptyTill();
  for (const t of tills) for (const b of TILL_BUCKETS) sum[b.code] = sum[b.code].add(t[b.code]);
  return { ...sum, total: tillTotal(sum) };
}

/* ──────────────── Cahier de liaison et incidents ──────────────── */

export const LOGBOOK_CATEGORIES = [
  { code: "info", label: "Information" },
  { code: "a_traiter", label: "À traiter" },
  { code: "client", label: "Client" },
  { code: "livraison", label: "Livraison" },
  { code: "equipe", label: "Équipe" },
] as const;
export type LogbookCategory = (typeof LOGBOOK_CATEGORIES)[number]["code"];
export const logbookCategoryLabel = (c: string) => LOGBOOK_CATEGORIES.find((x) => x.code === c)?.label ?? c;

export const INCIDENT_KINDS = [
  { code: "client", label: "Client (réclamation, litige, malaise)" },
  { code: "accident", label: "Accident ou blessure" },
  { code: "casse", label: "Casse ou perte de matériel" },
  { code: "vol", label: "Vol ou caisse" },
  { code: "securite", label: "Sécurité (alarme, intrusion, incendie)" },
  { code: "hygiene", label: "Hygiène (nuisibles, contamination)" },
  { code: "livraison", label: "Livraison" },
  { code: "autre", label: "Autre" },
] as const;
export type IncidentKind = (typeof INCIDENT_KINDS)[number]["code"];
export const incidentKindLabel = (c: string) => INCIDENT_KINDS.find((x) => x.code === c)?.label.replace(/ \(.*\)$/, "") ?? c;

export const INCIDENT_SEVERITIES = [
  { code: "mineur", label: "Mineur" },
  { code: "important", label: "Important" },
  { code: "grave", label: "Grave" },
] as const;
export type IncidentSeverity = (typeof INCIDENT_SEVERITIES)[number]["code"];
export const incidentSeverityLabel = (c: string) => INCIDENT_SEVERITIES.find((x) => x.code === c)?.label ?? c;

/** Rappel affiché pour un accident : ce registre ne remplace aucune déclaration officielle (aucun délai inventé). */
export const ACCIDENT_NOTICE = "Ce registre interne ne remplace pas la déclaration officielle d'un accident du travail : la démarche et ses délais sont à vérifier avec votre expert-comptable ou sur les sites officiels.";
