/**
 * Visite blanche HACCP (v0.384) : auto-contrôle comme le ferait un inspecteur de la DDPP, calculé uniquement à partir
 * des enregistrements et du paramétrage HACCP de l'établissement. Aucune IA, aucun service payant.
 *
 * Le niveau reprend les quatre niveaux publics d'Alim'confiance (Très satisfaisant, Satisfaisant, À améliorer,
 * À corriger de manière urgente). C'est une ESTIMATION d'auto-contrôle : elle ne remplace ni ne prédit la note
 * officielle, qui dépend de ce que l'inspecteur voit sur place (locaux, tenues, gestes, produits).
 *
 * Règle de lecture, celle d'un formateur d'hygiène :
 * - « urgent » : un risque pour le client aujourd'hui (produit périmé en cuisine, refroidissement raté, nuisibles actifs,
 *   aucun suivi du froid) ;
 * - « majeur » : un point qu'un inspecteur relèverait par écrit (enregistrements manquants, pas de plan de nettoyage,
 *   anomalie restée sans action corrective, pas de lutte contre les nuisibles) ;
 * - « mineur » : à reprendre, sans danger immédiat ;
 * - « conseil » : une bonne pratique, sans effet sur le niveau.
 */
import { type VisiteInput, type VisiteResult, SEVERITY_ORDER, levelOf, ouvrirVisite } from "./visite-blanche-commun";
import { chaineDuFroid, cuisson, reception, thermometres, tracabilite } from "./visite-blanche-produits";
import { autocontroles, nettoyage, nuisibles } from "./visite-blanche-locaux";
import { allergenes, formationHygiene, planSanitaire } from "./visite-blanche-documents";

export {
  type VisiteLevel,
  type GapSeverity,
  LEVELS,
  DOMAINS,
  type Completion,
  type VisiteInput,
  type VisiteResult,
  severityLabel,
  levelOf,
} from "./visite-blanche-commun";

export function visiteBlanche(i: VisiteInput, q = ""): VisiteResult {
  const v = ouvrirVisite(i, q);
  chaineDuFroid(v);
  thermometres(v);
  cuisson(v);
  tracabilite(v);
  reception(v);
  nettoyage(v);
  nuisibles(v);
  autocontroles(v);
  planSanitaire(v);
  formationHygiene(v);
  allergenes(v);
  const { gaps, ok } = v;
  gaps.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
  return { level: levelOf(gaps), gaps, ok, checked: gaps.length + ok.length };
}
