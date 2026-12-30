/**
 * Export RGPD d'un salarié : les choix enregistrés en code (« ayant_droit », « a_valider ») écrits en mots (C02-332).
 * La copie remise à la personne doit se lire sans explication (RGPD, article 12.1). Un code inconnu reste tel quel :
 * rien n'est caché. `tests/unit/export-salarie-en-mots.test.ts` compare ces listes aux valeurs permises en base.
 */
import { REGISTER_KINDS } from "@/lib/admin/registers";
import { SAFETY_TRAININGS } from "@/lib/admin/safety";
import { MEAL_PRICINGS } from "@/lib/services/haccp/staff-meals";
import { REQUEST_STATUS_LABEL } from "@/lib/services/team/employee-demandes";
import { TRANSPORT_KINDS } from "@/lib/services/team/employee-file";
import { CLOCK_KIND_LABEL, CLOCK_SOURCE_LABEL } from "@/lib/team/clock";
import { DISPENSE_REASONS } from "@/lib/team/coverage";
import { CANDIDATE_SOURCES, REVIEW_KINDS } from "@/lib/team/development";
import { HR_DOC_LABELS } from "@/lib/team/documents";
import { CATEGORIES, CONTRACT_KINDS } from "@/lib/team/hr";
import { ADJUSTMENT_COUNTERS } from "@/lib/team/leave";
import { ABSENCE_KINDS } from "@/lib/team/planning";
import { PASS_KINDS } from "@/lib/team/transport";

const liste = (l: readonly { code: string; label: string }[]): Record<string, string> =>
  Object.fromEntries(l.map((x) => [x.code, x.label]));

export const MOTS_EXPORT = {
  contrat: liste(CONTRACT_KINDS),
  categorie: liste(CATEGORIES),
  temps: { heures: "En heures", jours: "En jours (forfait)" },
  dpae: { enregistree: "Enregistrée", non_concernee_declaree: "Non concerné (déclaré par l'établissement)" },
  absence: liste(ABSENCE_KINDS),
  partie: { journee: "Journée", matin: "Matin", apres_midi: "Après-midi" },
  demande: REQUEST_STATUS_LABEL,
  compteur: liste(ADJUSTMENT_COUNTERS),
  pointage: CLOCK_KIND_LABEL,
  origine: CLOCK_SOURCE_LABEL,
  etatPointage: { ok: "Pris en compte", a_valider: "À valider", annule: "Annulé" },
  retenue: { acompte: "Acompte", saisie: "Saisie sur salaire" },
  etatRetenue: { demande: "En attente", accepte: "Accepté", refuse: "Refusé" },
  bandeHeures: { correction: "Correction", report: "Report sur l'année suivante" },
  periode: { semaine: "Semaine", mois: "Mois" },
  registre: liste(REGISTER_KINDS),
  sourceCandidat: liste(CANDIDATE_SOURCES),
  etapeCandidat: {
    nouveau: "Nouvelle candidature",
    preselection: "Présélection",
    entretien: "Entretien",
    essai: "Essai",
    offre: "Offre",
    embauche: "Embauche",
    refuse: "Candidature refusée",
    desiste: "Désistement",
  },
  formation: { ...liste(SAFETY_TRAININGS), hygiene: "Hygiène alimentaire", autre: "Autre" },
  etatFormation: { prevue: "Prévue", realisee: "Réalisée", annulee: "Annulée" },
  entretien: liste(REVIEW_KINDS),
  etatEntretien: { prevu: "Prévu", realise: "Réalisé", annule: "Annulé" },
  service: { midi: "Midi", soir: "Soir" },
  prixRepas: liste(MEAL_PRICINGS),
  disponibilite: { disponible: "Disponible", partiel: "Disponible en partie", indisponible: "Indisponible" },
  mutuelle: { adhesion: "Adhésion", dispense: "Dispense" },
  dispense: liste(DISPENSE_REASONS),
  indemnite: liste(TRANSPORT_KINDS),
  titre: liste(PASS_KINDS),
  controleTitre: { a_verifier: "À vérifier", valide: "Validé", refuse: "Refusé" },
  deposant: { salarie: "Le salarié", direction: "La direction" },
  motifTitre: {
    manquant: "Justificatif manquant",
    expire_bientot: "Titre qui expire bientôt",
    expire: "Titre expiré",
  },
  reponseTitre: { depose: "Justificatif déposé", sans_abonnement: "Pas d'abonnement" },
  documentSigne: HR_DOC_LABELS,
  signature: { en_attente: "En attente", signe: "Signé", refuse: "Refusé", annule: "Annulé" },
} satisfies Record<string, Record<string, string>>;

/** Le choix en mots ; vide s'il n'y en a pas, le code lui-même s'il n'est pas connu. */
export function mot(quoi: keyof typeof MOTS_EXPORT, code: string | null | undefined): string | null {
  if (!code) return null;
  const mots: Record<string, string> = MOTS_EXPORT[quoi];
  return Object.hasOwn(mots, code) ? mots[code]! : code;
}
