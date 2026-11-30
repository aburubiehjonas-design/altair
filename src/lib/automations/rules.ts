/**
 * Automatisations (module « Automatisations ») : règles « SI une situation apparaît ALORS prévenir ces personnes ».
 * Règles pures, sans base de données. Les situations sont celles déjà calculées par ALTAIR (alertes, relances) :
 * une automatisation ne décide rien et ne modifie aucune donnée, elle prévient.
 */
export const TRIGGERS = [
  { code: "haccp", label: "HACCP : non-conformité, relevé ou check-list à faire", source: "alerte" },
  { code: "tache", label: "Tâches en retard", source: "alerte" },
  { code: "maintenance", label: "Panne signalée ou entretien en retard", source: "alerte" },
  { code: "stock", label: "Produit sous le minimum ou en rupture", source: "alerte" },
  { code: "commande", label: "Commande fournisseur en retard", source: "alerte" },
  { code: "avoir", label: "Demande d'avoir sans réponse", source: "alerte" },
  { code: "reception", label: "Écart de réception (quantité reçue ou facturée)", source: "alerte" },
  { code: "prix", label: "Hausse de prix fournisseur", source: "alerte" },
  { code: "marge", label: "Marge d'un plat sous l'objectif", source: "alerte" },
  { code: "fiche", label: "Fiche technique au coût incomplet", source: "alerte" },
  { code: "document", label: "Document ou contrat à renouveler", source: "alerte" },
  { code: "avis", label: "Avis client négatif sans réponse", source: "alerte" },
  { code: "relance", label: "Relance commerciale à faire", source: "commercial" },
  { code: "resa_annulee", label: "Réservation du jour ou du lendemain annulée", source: "evenement" },
  { code: "groupe", label: "Nouvelle réservation de groupe (8 couverts ou plus)", source: "evenement" },
  { code: "devis_accepte", label: "Devis accepté par un client", source: "evenement" },
] as const;
export type TriggerCode = (typeof TRIGGERS)[number]["code"];
/** Événement : signalé une seule fois par personne et par règle (pas chaque jour comme une situation qui dure). */
export const isEventTrigger = (c: string) => TRIGGERS.some((t) => t.code === c && t.source === "evenement");
/** Un événement est repris s'il date de moins de ce délai (une passe manquée la nuit ne le perd pas). */
export const EVENT_WINDOW_HOURS = 24;
/** Seuil d'une réservation de groupe. */
export const GROUP_COVERS = 8;
export const triggerLabel = (c: string) => TRIGGERS.find((t) => t.code === c)?.label ?? c;
export const isTrigger = (c: string): c is TriggerCode => TRIGGERS.some((t) => t.code === c);

export const SEVERITIES = [
  { code: "warning", label: "Toutes (à surveiller et urgentes)" },
  { code: "danger", label: "Urgentes seulement" },
] as const;
export type Severity = (typeof SEVERITIES)[number]["code"];

/** Heures (Paris) pendant lesquelles les règles tournent : personne n'est réveillé la nuit. */
export const RUN_FROM_HOUR = 7;
export const RUN_UNTIL_HOUR = 22;
export const inRunWindow = (parisHour: number) => parisHour >= RUN_FROM_HOUR && parisHour < RUN_UNTIL_HOUR;
/** Plafond par passe et par personne : au-delà, un seul message récapitulatif. */
export const MAX_ITEMS_PER_PASS = 10;

export type Situation = { kind: string; severity: "danger" | "warning"; title: string; detail: string; href: string };

/** Clé d'une situation : la même situation n'est signalée qu'une fois par jour et par personne. */
export const situationKey = (s: Pick<Situation, "kind" | "href">) => `${s.kind}|${s.href}`.slice(0, 300);

/** Situations retenues par une règle (type et gravité). */
export function matches(rule: { trigger: string; minSeverity: string }, s: Situation): boolean {
  // Le déclencheur « document » couvre aussi les dates de préavis saisies (alerte document_preavis).
  if (s.kind !== rule.trigger && !(rule.trigger === "document" && s.kind === "document_preavis")) return false;
  return rule.minSeverity === "warning" || s.severity === "danger";
}
