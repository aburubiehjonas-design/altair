import { fmtHours } from "@/lib/team/planning";

/** « +3h », « −1h30 », « 0h » : écart ou solde signé, à la minute. */
export const signedHours = (min: number) => (min > 0 ? `+${fmtHours(min)}` : fmtHours(min));
