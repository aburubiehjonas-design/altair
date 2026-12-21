/**
 * Menus prédéfinis (v0.113) : catégories, occasions, disponibilité par date et correspondance automatique
 * avec une demande de groupe (date, convives, budget). Montants en décimal exact (Money), jamais en flottant.
 */
import { Money } from "@/lib/finance";

export interface MenuLine {
  label: string;
  description: string | null;
  unitPriceTtc: string;
  vatRate: string;
}
export interface MenuLike {
  id: string;
  name: string;
  category: string;
  occasion: string | null;
  lines: readonly MenuLine[];
  minGuests: number | null;
  maxGuests: number | null;
  availableFrom: string | null;
  availableTo: string | null;
  active: boolean;
}

/** Prix TTC par personne : somme des lignes. */
export const perPersonTtc = (lines: readonly MenuLine[]) =>
  lines.reduce((s, l) => s.add(Money.of(l.unitPriceTtc)), Money.of("0"));

export type Availability = "permanent" | "en_cours" | "a_venir" | "termine" | "inactif";
export function availability(m: Pick<MenuLike, "active" | "availableFrom" | "availableTo">, day: string): Availability {
  if (!m.active) return "inactif";
  if (!m.availableFrom && !m.availableTo) return "permanent";
  if (m.availableTo && day > m.availableTo) return "termine";
  if (m.availableFrom && day < m.availableFrom) return "a_venir";
  return "en_cours";
}
