import { Money, formatEUR } from "@/lib/finance";
import { dateFr } from "@/lib/format/premier-du-mois";
import { type treasury } from "@/lib/services/finance/bank-tresorerie";

/** Trésorerie d'un établissement qui a au moins un compte. */
export type Releves = Extract<Awaited<ReturnType<typeof treasury>>, { hasData: true }>;
export const day = (iso: string) =>
  dateFr({ timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }).format(new Date(`${iso}T12:00:00Z`));
export const eur = (v: string) => formatEUR(Money.of(v));
