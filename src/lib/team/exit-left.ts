/** Compteurs restants d'un salarié à son départ, en clair pour la fin de mois (C02-232). Module pur. */
import { fmtDays, fmtRestHours, isNegative } from "@/lib/team/leave";
import { halvesText, holidayGapText } from "@/lib/team/holiday-rights";

export interface ExitBalances {
  /** Congés restants en jours ; null sans droit (extra, dirigeant). */
  cp: { days: string; toConfirm: boolean } | null;
  restMin: number;
  holidayHalves: number;
  /** Fériés d'une semaine sans planning. */
  holidayUnknown: number;
}

const leave = (cp: NonNullable<ExitBalances["cp"]>) => {
  if (cp.toConfirm) return "congés restants à confirmer avec le bulletin";
  return isNegative(cp.days)
    ? `${fmtDays(cp.days.replace("-", ""))} de congés pris en trop`
    : `${fmtDays(cp.days)} de congés restants`;
};

/** « 12,5 j de congés restants, 2 jours de férié à compenser » : à vérifier avec le bulletin, jamais un montant. */
export const exitLeftText = (x: ExitBalances): string =>
  [
    x.cp && leave(x.cp),
    x.restMin > 0 && `${fmtRestHours(x.restMin)} de repos compensateur`,
    x.holidayHalves > 0 && `${halvesText(x.holidayHalves)} de férié à compenser, sauf si déjà payés`,
    holidayGapText(x.holidayUnknown),
  ]
    .filter(Boolean)
    .join(", ");
