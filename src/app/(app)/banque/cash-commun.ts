/** Trésorerie : dates, montants et libellés communs aux encadrés (voir `cash-view.tsx`). */
import { Money, formatEUR } from "@/lib/finance";
import { dateFr } from "@/lib/format/premier-du-mois";
import type { DueItem } from "@/lib/services/finance/cash-position-commun";

export const day = (iso: string) =>
  dateFr({ timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }).format(new Date(`${iso}T12:00:00Z`));
export const fr = (iso: string) => iso.split("-").reverse().join("/");
export const eur = (v: string) => formatEUR(Money.of(v));
export const KIND: Record<DueItem["kind"], { label: string; tone: "neutral" | "info" | "warning" | "success" }> = {
  fournisseur: { label: "Fournisseur", tone: "neutral" },
  client: { label: "Client", tone: "success" },
  tva: { label: "TVA", tone: "warning" },
  prevu: { label: "Prévu", tone: "info" },
  habituel: { label: "Habituel", tone: "neutral" },
};
