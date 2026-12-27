/**
 * Congés familiaux au-delà de leur durée légale (C02-242) : à vérifier avant d'envoyer le mois, car le congé de naissance est
 * payé par l'employeur et les autres sont indemnisés jusqu'à leur limite seulement. Jamais un blocage : un accord plus
 * favorable reste possible. Lu le 27/12/2026 : enfant malade, service-public.gouv.fr F151 (L1225-61) ; naissance et
 * paternité, ameli.fr (25 jours calendaires, 32 pour des naissances multiples, 30 de plus si l'enfant est hospitalisé) ;
 * congé supplémentaire de naissance, ameli.fr (1 ou 2 mois). Module pur.
 */
import { pluriel } from "@/lib/format/pluriel";
import { addDays } from "./planning";

interface Cap {
  /** Jours au plus sur la période. */
  max: number;
  /** Premier jour de la période, d'après le dernier jour du mois envoyé. */
  from: (last: string) => string;
  label: string;
  rule: string;
}

/** Une naissance : le congé se prend dans les mois qui la suivent ; une autre naissance dans l'année reste à vérifier. */
const yearBack = (last: string) => addDays(last, -364);

const CAPS = {
  enfant_malade: {
    max: 3,
    from: (last) => `${last.slice(0, 4)}-01-01`,
    label: "congé pour enfant malade cette année",
    rule: "3 jours par an, 5 si l'enfant a moins d'un an ou avec 3 enfants de moins de 16 ans",
  },
  conge_naissance: {
    max: 3,
    from: yearBack,
    label: "congé de naissance",
    rule: "3 jours payés par naissance",
  },
  conge_paternite: {
    max: 25,
    from: yearBack,
    label: "congé de paternité",
    rule: "25 jours, 32 pour des jumeaux, 30 de plus si l'enfant est hospitalisé",
  },
  conge_naissance_supp: {
    max: 62,
    from: yearBack,
    label: "congé supplémentaire de naissance",
    rule: "2 mois au plus",
  },
} satisfies Record<string, Cap>;
export const CAPPED_LEAVES = Object.keys(CAPS) as (keyof typeof CAPS)[];
/** Premier jour utile à lire pour un mois qui finit à `last`. */
export const capsSince = yearBack;

export interface LeaveDay {
  date: string;
  kind: string;
  part: string;
}

/** Dépassements du mois `[first, last]` ; un congé sans jour ce mois-ci n'est plus à signaler. */
export function leavesOverCap(absences: readonly LeaveDay[], first: string, last: string): string[] {
  return Object.entries(CAPS).flatMap(([kind, cap]) => {
    const from = cap.from(last);
    const days = absences.filter((a) => a.kind === kind && a.date >= from && a.date <= last);
    if (!days.some((a) => a.date >= first)) return [];
    // Comptés en demi-journées : un nombre entier, sans arrondi.
    const halves = days.reduce((t, a) => t + (a.part === "journee" ? 2 : 1), 0);
    return halves > cap.max * 2 ? [`${pluriel(halves / 2, "jour")} de ${cap.label} (${cap.rule})`] : [];
  });
}
