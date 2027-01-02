import { addDays } from "@/lib/reservations/rules";

/** Clé enregistrée depuis plus de 335 jours : si elle a été créée pour 12 mois, elle s'arrête dans le mois (F-24). */
export const CLE_RAPPEL_JOURS = 335;
/** Toujours acceptée après ce délai : elle dure plus de 12 mois, le rappel s'arrête (C07-305). */
export const CLE_RAPPEL_FIN_JOURS = 380;

/** Pennylane ne donne pas la date de fin d'une clé : seul son jour d'enregistrement dit si elle peut s'arrêter bientôt. */
export const cleBientotFinie = (savedAt: string | null | undefined, today: string): boolean =>
  !!savedAt && addDays(savedAt, CLE_RAPPEL_JOURS) < today && today <= addDays(savedAt, CLE_RAPPEL_FIN_JOURS);
