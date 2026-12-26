import { schema } from "@/lib/db/pool";
import { DomainError } from "@/lib/errors";
import { type PeriodeLue, lirePeriode } from "@/lib/ialtair/periode";
import { simulationDemandee } from "@/lib/ialtair/precision";
import { calculDemande } from "@/lib/ialtair/calculs";

export class IaltairError extends DomainError {}
/** Modèle inscrit dans l'historique : des règles, pas une IA. */
export const MODELE = "regles";
export const PAR_MINUTE = 20;
export const PAR_JOUR = 300;
export const C = schema.aiConversations,
  M = schema.aiMessages;
/** Mots trop courants pour désigner à eux seuls un établissement. */
export const BANALS = new Set(
  "restaurant brasserie bistrot bistro cafe caisse marche table maison cuisine chez grand petit bar comptoir banque terrasse service carte menu chef jour soir midi semaine".split(
    " ",
  ),
);
/** « Combien de couverts à 30 € pour faire 9 000 € » écrit son ticket : il passe avant la simulation au ticket habituel. */
export const compteDe = (texte: string, today: string, periode?: PeriodeLue | null) => {
  const c = calculDemande(texte, today, periode);
  // « Combien de couverts demain soir » : les réservations, et non des ventes à venir.
  if (c?.genre === "ticket_service" && c.couverts) {
    const p = periode ?? lirePeriode(texte, today);
    if (p && p.period.to >= today) return null;
  }
  return c && (c.genre === "couverts_a" || c.genre === "tenir_baisse" || !simulationDemandee(texte)) ? c : null;
};
