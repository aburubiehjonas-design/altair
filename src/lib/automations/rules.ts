/**
 * Automatisations (module « Automatisations ») : règles « SI une situation apparaît ALORS prévenir ces personnes,
 * ou préparer un brouillon ». Règles pures, sans base de données. Les situations sont celles déjà calculées par ALTAIR
 * (alertes, relances, résultat estimé, pointages) : une automatisation ne décide rien et ne modifie aucune donnée.
 * Un brouillon (bon de commande, demande d'avoir, demande d'intervention) n'existe dans son module qu'une fois validé
 * par une personne qui en a le droit (v0.88) : rien n'est commandé, envoyé ni payé automatiquement.
 */
import { typedNumber } from "@/lib/format/nombre-saisi";
import { D, toDecimal } from "@/lib/finance";
import { LATE_TOLERANCE_MINUTES } from "@/lib/team/clock";

/** Groupes du formulaire (optgroups) : alerte, commercial, événement, finances, pointage. */
export type TriggerGroup = "alerte" | "commercial" | "evenement" | "finance" | "pointage";

/**
 * `source` : d'où vient la situation (alerte du centre d'alertes, relance commerciale, événement, calcul propre au déclencheur).
 * `once` : signalée une seule fois par occurrence (et non chaque jour tant qu'elle dure).
 */
export const TRIGGERS = [
  {
    code: "haccp",
    label: "HACCP : non-conformité, relevé ou liste de contrôle à faire",
    source: "alerte",
    group: "alerte",
    once: false,
  },
  { code: "tache", label: "Tâches en retard", source: "alerte", group: "alerte", once: false },
  {
    code: "maintenance",
    label: "Panne signalée ou entretien en retard",
    source: "alerte",
    group: "alerte",
    once: false,
  },
  { code: "stock", label: "Produit sous le minimum ou en rupture", source: "alerte", group: "alerte", once: false },
  {
    code: "ecart_fournisseur",
    label: "Écart fournisseur : bon de livraison ou facture Pennylane différent de la commande",
    source: "alerte",
    group: "alerte",
    once: false,
  },
  {
    code: "peremption",
    label: "Produit périmé ou proche de sa date limite (DLC / DDM)",
    source: "alerte",
    group: "alerte",
    once: false,
  },
  { code: "commande", label: "Commande fournisseur en retard", source: "alerte", group: "alerte", once: false },
  { code: "avoir", label: "Demande d'avoir sans réponse", source: "alerte", group: "alerte", once: false },
  {
    code: "reception",
    label: "Écart de réception (quantité reçue ou facturée)",
    source: "alerte",
    group: "alerte",
    once: false,
  },
  { code: "marge", label: "Marge d'un plat sous l'objectif", source: "alerte", group: "alerte", once: false },
  { code: "fiche", label: "Fiche technique au coût incomplet", source: "alerte", group: "alerte", once: false },
  { code: "document", label: "Document ou contrat à renouveler", source: "alerte", group: "alerte", once: false },
  { code: "avis", label: "Avis client négatif sans réponse", source: "alerte", group: "alerte", once: false },
  { code: "relance", label: "Relance commerciale à faire", source: "commercial", group: "commercial", once: false },
  {
    code: "resa_annulee",
    label: "Réservation du jour ou du lendemain annulée",
    source: "evenement",
    group: "evenement",
    once: true,
  },
  {
    code: "groupe",
    label: "Nouvelle réservation de groupe (8 couverts ou plus)",
    source: "evenement",
    group: "evenement",
    once: true,
  },
  { code: "devis_accepte", label: "Devis accepté par un client", source: "evenement", group: "evenement", once: true },
  // Réputation (v0.90) : avis 1 ou 2 ★ dont la règle de réponse est « alerte » ou « transmettre » (danger = alerte).
  {
    code: "avis_negatif",
    label: "Nouvel avis 1 ou 2 étoiles (selon les règles de réponse)",
    source: "evenement",
    group: "evenement",
    once: true,
  },
  // Finances (v0.88) : « prix » garde son code (règles existantes compatibles), présenté avec les finances.
  { code: "prix", label: "Hausse de prix fournisseur", source: "alerte", group: "finance", once: false },
  {
    code: "masse_salariale",
    label: "Masse salariale au-dessus du seuil (% du CA)",
    source: "alerte",
    group: "finance",
    once: false,
  },
  {
    code: "food_cost",
    label: "Coût nourriture au-dessus de l'objectif",
    source: "calcul",
    group: "finance",
    once: false,
  },
  {
    code: "ecart_stock",
    label: "Écart de stock inexpliqué (entre deux inventaires)",
    source: "calcul",
    group: "finance",
    once: true,
  },
  // Pointage (v0.88) : une fois par salarié et par journée de service.
  { code: "retard", label: "Arrivée en retard sur le shift prévu", source: "calcul", group: "pointage", once: true },
  { code: "sortie_manquante", label: "Départ non pointé", source: "calcul", group: "pointage", once: true },
  { code: "heures_sup", label: "Heures au-delà du planning", source: "calcul", group: "pointage", once: true },
] as const satisfies readonly { code: string; label: string; source: string; group: TriggerGroup; once: boolean }[];
export type TriggerCode = (typeof TRIGGERS)[number]["code"];

const triggerOf = (c: string) => TRIGGERS.find((t) => t.code === c);
/** Événement : signalé une seule fois par personne et par règle (pas chaque jour comme une situation qui dure). */
export const isEventTrigger = (c: string) => triggerOf(c)?.source === "evenement";
/** Signalé une seule fois par occurrence (événements, écart de stock, pointage). */
export const isOnceTrigger = (c: string) => triggerOf(c)?.once === true;
/** Déclencheur calculé par automation-triggers.ts (finances, pointage), et non lu dans le centre d'alertes. */
export const isComputedTrigger = (c: string, params: RuleParams = {}) =>
  triggerOf(c)?.source === "calcul" || (c === "masse_salariale" && !!params.thresholdPct);
/** Un événement est repris s'il date de moins de ce délai (une passe manquée la nuit ne le perd pas). */
export const EVENT_WINDOW_HOURS = 24;
/** Seuil d'une réservation de groupe. */
export const GROUP_COVERS = 8;
export const triggerLabel = (c: string) => triggerOf(c)?.label ?? c;
export const isTrigger = (c: string): c is TriggerCode => TRIGGERS.some((t) => t.code === c);

export const SEVERITIES = [
  { code: "warning", label: "Toutes (à surveiller et urgentes)" },
  { code: "danger", label: "Urgentes seulement" },
] as const;

/* ───────── Actions (ALORS) ───────── */

export const ACTIONS = [
  { code: "notify", label: "Prévenir", card: "prévenir", kind: null, triggers: null },
  {
    code: "draft_purchase_order",
    label: "Préparer un bon de commande",
    card: "préparer un bon de commande (brouillon à valider)",
    kind: "purchase_order",
    triggers: ["stock"],
  },
  {
    code: "draft_credit_request",
    label: "Préparer une demande d'avoir",
    card: "préparer une demande d'avoir (brouillon à valider)",
    kind: "credit_request",
    triggers: ["reception"],
  },
  {
    code: "draft_maintenance_request",
    label: "Préparer une demande d'intervention",
    card: "préparer une demande d'intervention (brouillon à valider)",
    kind: "maintenance_request",
    triggers: ["maintenance"],
  },
] as const;
export type ActionCode = (typeof ACTIONS)[number]["code"];
export type DraftAction = Exclude<ActionCode, "notify">;
export type DraftKind = "purchase_order" | "credit_request" | "maintenance_request";
export const isAction = (c: string): c is ActionCode => ACTIONS.some((a) => a.code === c);
export const isDraftAction = (c: string): c is DraftAction => c !== "notify" && isAction(c);

/** Droit nécessaire pour créer une règle qui prépare ce brouillon, et pour le valider ou l'écarter. */
export const ACTION_PERMISSION = {
  draft_purchase_order: "purchases.manage",
  draft_credit_request: "purchases.manage",
  draft_maintenance_request: "maintenance.manage",
} as const satisfies Record<DraftAction, string>;
export const KIND_PERMISSION = {
  purchase_order: "purchases.manage",
  credit_request: "purchases.manage",
  maintenance_request: "maintenance.manage",
} as const satisfies Record<DraftKind, string>;
export const DRAFT_KIND_LABEL: Record<DraftKind, string> = {
  purchase_order: "Bon de commande",
  credit_request: "Demande d'avoir",
  maintenance_request: "Demande d'intervention",
};
export const actionKind = (a: DraftAction): DraftKind => ACTIONS.find((x) => x.code === a)!.kind as DraftKind;

/** « Prévenir » vaut pour toutes les situations ; un brouillon seulement pour la situation qui le justifie. */
export function isActionAllowed(action: string, trigger: string): boolean {
  const a = ACTIONS.find((x) => x.code === action);
  if (!a || !isTrigger(trigger)) return false;
  return a.triggers === null || (a.triggers as readonly string[]).includes(trigger);
}

/* ───────── Seuils (paramètres) ───────── */

/** Montants et pourcentages en chaînes décimales (jamais de flottant) ; minutes en entier. */
export interface RuleParams {
  thresholdPct?: string;
  minAmountEur?: string;
  minutes?: number;
}

type ParamSpec = {
  thresholdPct?: "optional";
  minAmountEur?: "required";
  minutes?: { default: number; min: number; max: number };
};
/**
 * Seuils par déclencheur. Les valeurs par défaut sont des réglages ALTAIR, modifiables : ce ne sont pas des seuils légaux.
 * - masse_salariale.thresholdPct : facultatif (sinon le seuil du paramètre de masse salariale ou du budget) ;
 * - food_cost.thresholdPct : facultatif (sinon l'objectif food cost du budget du mois ; sans objectif, rien n'est signalé) ;
 * - ecart_stock.minAmountEur : obligatoire, aucun défaut inventé ;
 * - retard.minutes : au-delà de ce retard (au moins la tolérance de la pointeuse) ;
 * - sortie_manquante.minutes : délai après la fin prévue du dernier shift ;
 * - heures_sup.minutes : au-delà de ce dépassement du planning.
 */
export const PARAMS_SPEC: Partial<Record<TriggerCode, ParamSpec>> = {
  masse_salariale: { thresholdPct: "optional" },
  food_cost: { thresholdPct: "optional" },
  ecart_stock: { minAmountEur: "required" },
  retard: { minutes: { default: 15, min: LATE_TOLERANCE_MINUTES, max: 240 } },
  sortie_manquante: { minutes: { default: 60, min: 0, max: 600 } },
  heures_sup: { minutes: { default: 30, min: 1, max: 600 } },
};
export const DEFAULT_MINUTES = { retard: 15, sortie_manquante: 60, heures_sup: 30 } as const;

export class RuleParamsError extends Error {}

const decimalText = (v: unknown, label: string): D => {
  if (typeof v === "number") return toDecimal(v, label); // un flottant (0.1) lève : c'est voulu
  const s = typedNumber(String(v ?? ""), "€%");
  return toDecimal(s, label);
};

/**
 * Seuils retenus pour un déclencheur (les champs sans objet sont ignorés). Lève RuleParamsError avec un message clair.
 * Les chaînes vides valent « non renseigné ».
 */
export function parseRuleParams(trigger: string, raw: Record<string, unknown> | null | undefined): RuleParams {
  const spec = PARAMS_SPEC[trigger as TriggerCode];
  const r = raw ?? {};
  const out: RuleParams = {};
  if (!spec) return out;
  const empty = (v: unknown) => v === undefined || v === null || (typeof v === "string" && v.trim() === "");
  if (spec.thresholdPct && !empty(r.thresholdPct)) {
    let d: D;
    try {
      d = decimalText(r.thresholdPct, "Seuil");
    } catch {
      throw new RuleParamsError("Seuil en % invalide (ex. 32,5).");
    }
    if (d.lte(0) || d.gt(100)) throw new RuleParamsError("Le seuil en % doit être compris entre 0 et 100.");
    out.thresholdPct = d.toDecimalPlaces(2).toFixed();
  }
  if (spec.minAmountEur) {
    if (empty(r.minAmountEur))
      throw new RuleParamsError("Indiquez le montant à partir duquel un écart de stock est signalé (en euros).");
    let d: D;
    try {
      d = decimalText(r.minAmountEur, "Montant");
    } catch {
      throw new RuleParamsError("Montant invalide (ex. 150 ou 150,50).");
    }
    if (d.lt(0) || d.gt(1_000_000)) throw new RuleParamsError("Montant hors limites.");
    out.minAmountEur = d.toDecimalPlaces(2).toFixed(2);
  }
  if (spec.minutes) {
    if (empty(r.minutes)) out.minutes = spec.minutes.default;
    else {
      const n = typeof r.minutes === "number" ? r.minutes : Number(String(r.minutes).trim());
      if (!Number.isInteger(n)) throw new RuleParamsError("Minutes : nombre entier attendu.");
      if (n < spec.minutes.min || n > spec.minutes.max)
        throw new RuleParamsError(`Minutes : entre ${spec.minutes.min} et ${spec.minutes.max}.`);
      out.minutes = n;
    }
  }
  return out;
}

/** Minutes d'une règle de pointage (défaut ALTAIR si non renseigné). */
export const ruleMinutes = (trigger: keyof typeof DEFAULT_MINUTES, params: RuleParams) =>
  params.minutes ?? DEFAULT_MINUTES[trigger];

/* ───────── Passage ───────── */

/** Heures (Paris) pendant lesquelles les règles tournent : personne n'est réveillé la nuit. */
export const RUN_FROM_HOUR = 7;
export const RUN_UNTIL_HOUR = 22;
export const inRunWindow = (parisHour: number) => parisHour >= RUN_FROM_HOUR && parisHour < RUN_UNTIL_HOUR;
/** Plafond par passe et par personne : au-delà, un seul message récapitulatif. */
export const MAX_ITEMS_PER_PASS = 10;

export type Situation = {
  kind: string;
  severity: "danger" | "warning";
  title: string;
  detail: string;
  href: string;
  /** Clé d'occurrence (déclencheurs « une fois »). */ occurrenceKey?: string;
};

const KEY_MAX = 300;
/** Clé d'une situation : la même situation n'est signalée qu'une fois par jour et par personne (une fois tout court si `once`). */
export const situationKey = (s: Pick<Situation, "kind" | "href"> & { occurrenceKey?: string }) =>
  (s.occurrenceKey ?? `${s.kind}|${withoutPeriod(s.href)}`).slice(0, KEY_MAX);

/**
 * Lien sans sa période (« from », « to ») : ces dates avancent chaque jour, alors que la situation est la même. Gardées dans la
 * clé, un délai « seulement si cela dure » repartait de zéro chaque jour et l'alerte n'arrivait jamais (C19-191).
 */
const withoutPeriod = (href: string) => {
  const [path, query] = href.split("?", 2);
  if (!query) return href;
  const kept = query.split("&").filter((x) => !/^(?:from|to)=/.test(x));
  return kept.length ? `${path}?${kept.join("&")}` : path!;
};

const OTHERS_SHOWN = 3;
/**
 * Deux situations d'une même page n'ont qu'une clé : une seule partait, l'autre était perdue sans un mot, et une règle avec
 * délai s'arrêtait en erreur (C19-192). Elles sont réunies : la plus grave donne le titre, les autres sont nommées.
 */
export function mergeSituations(found: readonly Situation[]): Situation[] {
  const byKey = new Map<string, Situation[]>();
  for (const s of found) {
    const k = situationKey(s);
    byKey.set(k, [...(byKey.get(k) ?? []), s]);
  }
  return [...byKey.values()].map((same) => {
    if (same.length === 1) return same[0]!;
    const main = same.find((s) => s.severity === "danger") ?? same[0]!;
    const others = same.filter((s) => s !== main).map((s) => s.title);
    const rest = others.length - OTHERS_SHOWN;
    return {
      ...main,
      detail: `Aussi : ${others.slice(0, OTHERS_SHOWN).join(" ; ")}${rest > 0 ? ` ; et ${rest} de plus` : ""} · ${main.detail}`,
    };
  });
}

/** Situations retenues par une règle (type et gravité). */
export function matches(rule: { trigger: string; minSeverity: string }, s: Situation): boolean {
  // Le déclencheur « document » couvre aussi les dates de préavis saisies (alerte document_preavis).
  if (s.kind !== rule.trigger && !(rule.trigger === "document" && s.kind === "document_preavis")) return false;
  return rule.minSeverity === "warning" || s.severity === "danger";
}

/* ───────── Clés d'occurrence (idempotence, 300 caractères au plus) ───────── */

/** Bon de commande : un épisode de réapprovisionnement par produit (nouvelle entrée de stock = nouvel épisode). */
export const stockOccurrenceKey = (establishmentId: string, itemId: string, lastInflow: string | null) =>
  `po|${establishmentId}|${itemId}|${lastInflow ?? "initial"}`.slice(0, KEY_MAX);
/** Demande d'avoir : une commande et l'ensemble des factures liées (une facture de plus = un nouvel écart). */
export const creditOccurrenceKey = (orderId: string, invoiceIds: string[]) =>
  `da|${orderId}|${[...invoiceIds].sort().join(",")}`.slice(0, KEY_MAX);
/** Demande d'intervention : une panne, ou une échéance d'entretien dépassée. */
export const maintenanceOccurrenceKey = (o: { issueId: string } | { equipmentId: string; nextDue: string }) =>
  ("issueId" in o ? `mi|issue:${o.issueId}` : `mi|service:${o.equipmentId}|${o.nextDue}`).slice(0, KEY_MAX);
export const lateKey = (employeeId: string, day: string) => `retard|${employeeId}|${day}`;
export const missingOutKey = (employeeId: string, day: string) => `sortie|${employeeId}|${day}`;
export const overtimeKey = (employeeId: string, day: string) => `hs|${employeeId}|${day}`;
export const stockGapKey = (closingInventoryId: string) => `ecart|${closingInventoryId}`;
export const foodCostKey = (establishmentId: string, month: string) => `fc|${establishmentId}|${month.slice(0, 7)}`;

/* ───────── Quantité proposée d'un bon de commande ───────── */

/**
 * Quantité à commander : jusqu'au stock cible (toOrder) ; sinon jusqu'au minimum ; sinon null (« Donnée manquante »,
 * à saisir à la validation). Avec un conditionnement, en colis arrondis au supérieur. Jamais négative.
 */
export function reorderAmount(r: {
  quantity: D | null;
  minStock: D | null;
  targetStock: D | null;
  packSize: string | null;
}): { units: D | null; amount: D | null; inPacks: boolean } {
  const inPacks = !!r.packSize && new D(r.packSize).gt(0);
  if (r.quantity === null) return { units: null, amount: null, inPacks };
  const goal = r.targetStock ?? r.minStock;
  if (!goal) return { units: null, amount: null, inPacks };
  const units = D.max(goal.minus(r.quantity), 0);
  if (units.isZero()) return { units, amount: units, inPacks };
  if (!inPacks) return { units, amount: units.toDecimalPlaces(4, D.ROUND_UP), inPacks };
  const packs = units.div(r.packSize!).toDecimalPlaces(0, D.ROUND_UP);
  return { units: packs.times(r.packSize!), amount: packs, inPacks };
}
