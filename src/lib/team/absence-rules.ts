/**
 * Règles de paie par code d'absence (v0.264), imprimées dans l'export mensuel pour la ou le comptable (PDF et Excel).
 * Repères du droit commun et de la CCN HCR (IDCC 1979), vérifiés le 2026-12-08 (service-public.gouv.fr,
 * code.travail.gouv.fr) : le gestionnaire de paie reste juge du traitement exact (ancienneté, prévoyance, accord).
 * ALTAIR ne calcule ni indemnité ni retenue : il signale la règle qui s'applique à chaque code présent dans le mois.
 */

/** Une ligne par style de case (`CellStyle`) : clé = code d'absence de `ABSENCE_KINDS` (ou « rest »). */
export const PAY_RULES: Record<string, string> = {
  rest: "Repos hebdomadaire : pas d'incidence sur la paie.",
  repos_hebdo: "Repos hebdomadaire : pas d'incidence sur la paie.",
  conge_paye:
    "Payé : indemnité de congés payés (la plus favorable entre maintien du salaire et 1/10e). Décompté du solde de CP.",
  maladie:
    "Non payé par l'employeur pendant les 3 jours de carence de la Sécurité sociale (IJSS ensuite). Maintien de salaire légal après 1 an d'ancienneté, à partir du 8e jour d'absence (ou selon convention / prévoyance). Joindre l'avis d'arrêt. Ouvre 2 jours ouvrables de CP par mois d'arrêt.",
  accident_travail:
    "Jour de l'accident payé en entier par l'employeur. IJSS dès le lendemain, sans carence ; maintien de salaire légal dès le 1er jour (1 an d'ancienneté). Déclaration d'accident à la CPAM sous 48 h. Assimilé à du travail effectif pour les CP.",
  accident_trajet:
    "Traité comme un accident du travail par la Sécurité sociale (IJSS sans carence). Déclaration à la CPAM sous 48 h. Maintien de salaire légal comme pour une maladie : après 1 an d'ancienneté, à partir du 8e jour d'absence. Assimilé à du travail effectif pour les CP.",
  maladie_pro:
    "Comme un accident du travail : IJSS sans carence, maintien de salaire dès le 1er jour (1 an d'ancienneté). Déclaration faite par le salarié. Assimilé à du travail effectif pour les CP.",
  temps_partiel_therapeutique:
    "Salaire des heures travaillées + IJSS pour la part non travaillée (prescription du médecin, accord de la CPAM).",
  recuperation: "Payé : repos compensateur pris sur le compteur de récupération, pas de retenue.",
  repos_comp_nuit: "Payé : contrepartie en repos du travail de nuit, pas de retenue.",
  recup_bande: "Payé : récupération de la bande d'heures (lissage), le salaire du contrat est maintenu.",
  recup_ferie: "Payé : récupération d'un jour férié travaillé, pas de retenue.",
  ferie: "Payé si chômé : 1er mai toujours ; autres fériés garantis par la CCN HCR (après 1 an d'ancienneté).",
  formation: "Payé : temps de travail effectif.",
  examen: "Payé ou non selon le motif (à préciser au gestionnaire de paie).",
  visite_medicale: "Payé : temps de travail effectif (visites de la médecine du travail).",
  evenement_familial:
    "Payé par l'employeur, durées légales : mariage ou PACS 4 j, naissance ou adoption 3 j, décès conjoint, parent, frère ou sœur 3 j, décès d'un enfant 12 à 14 j…",
  sans_solde: "Non payé : retenue proportionnelle sur le salaire. Contrat suspendu.",
  absence_justifiee: "Payé ou non selon le motif (à préciser au gestionnaire de paie).",
  absence_injustifiee: "Non payé : retenue proportionnelle au temps d'absence (aucune autre sanction pécuniaire).",
  noshow: "Absence constatée sur un shift prévu : retenue proportionnelle sauf justificatif reçu ensuite.",
  indisponibilite: "Hors planning : pas d'incidence sur la paie.",
  chomage_partiel:
    "Indemnité d'activité partielle versée par l'employeur à la place du salaire, remboursée par l'État (demande préalable sur le portail activité partielle).",
  conge_parental: "Non payé : contrat suspendu (prestation versée par la CAF). N'ouvre pas de congés payés.",
  conge_maternite:
    "Indemnités journalières de la Sécurité sociale, sans carence ; complément selon convention / prévoyance. Assimilé à du travail effectif pour les CP.",
  conge_paternite:
    "Indemnités journalières de la Sécurité sociale (25 jours calendaires, 32 en cas de naissances multiples). Assimilé à du travail effectif pour les CP.",
  conge_naissance: "Payé par l'employeur : 3 jours pour chaque naissance (à prendre autour de la naissance).",
  conge_naissance_supp:
    "Congé supplémentaire de naissance (depuis le 1er juillet 2026) : indemnisé par la Sécurité sociale, contrat suspendu. N'ouvre pas de congés payés, sauf accord plus favorable.",
  conge_adoption:
    "Indemnités journalières de la Sécurité sociale, sans carence. Assimilé à du travail effectif pour les CP.",
  enfant_malade:
    "Non payé (sauf accord plus favorable) : 3 jours par an, 5 si l'enfant a moins d'un an ou s'il y a 3 enfants ou plus de moins de 16 ans.",
  presence_parentale:
    "Non payé : allocation journalière de présence parentale versée par la CAF. N'ouvre pas de congés payés.",
  proche_aidant: "Non payé : allocation journalière du proche aidant versée par la CAF. N'ouvre pas de congés payés.",
  mise_a_pied: "Disciplinaire : non payée. Conservatoire : payée si aucune faute grave n'est retenue ensuite.",
  repas_an:
    "Avantage en nature nourriture : nombre de repas du mois × valeur forfaitaire URSSAF de l'année (HCR : repas fourni ou indemnité compensatrice). Point orange (PDF) ou 🍽 (Excel) = jour avec repas.",
  acompte: "Acompte déjà versé sur le salaire du mois : à déduire du net à payer.",
  saisie:
    "Saisie sur salaire : montant à retenir sur le net et à reverser au créancier indiqué (dans la limite de la quotité saisissable fixée par l'acte).",
  greve: "Non payé : retenue strictement proportionnelle à la durée de la grève.",
};

const OTHER = "Absence non répertoriée : préciser le traitement au gestionnaire de paie.";
export const payRule = (style: string) => PAY_RULES[style] ?? OTHER;
