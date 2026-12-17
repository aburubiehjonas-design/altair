/**
 * Menus prédéfinis (v0.113) : catégories, occasions, disponibilité par date et correspondance automatique
 * avec une demande de groupe (date, convives, budget). Montants en décimal exact (Money), jamais en flottant.
 */
import { Money } from "@/lib/finance";

export const MENU_CATEGORIES = [
  { code: "carte", label: "Mes menus", hint: "Formules de la carte (menu du midi, dégustation…)." },
  { code: "groupe", label: "Menus de groupe", hint: "Proposés aux groupes, séminaires et privatisations." },
  { code: "evenement", label: "Menus d'événement", hint: "Noël, Saint-Valentin, Nouvel An… actifs à leurs dates." },
] as const;

/** Occasions proposées ; les dates restent celles que vous saisissez (aucune date imposée). */
export const OCCASIONS = [
  { code: "noel", label: "Noël", from: "12-24", to: "12-25" },
  { code: "nouvel_an", label: "Nouvel An / Saint-Sylvestre", from: "12-31", to: "12-31" },
  { code: "saint_valentin", label: "Saint-Valentin", from: "02-14", to: "02-14" },
  { code: "paques", label: "Pâques", from: null, to: null },
  { code: "fete_des_meres", label: "Fête des mères", from: null, to: null },
  { code: "fete_des_peres", label: "Fête des pères", from: null, to: null },
  { code: "beaujolais", label: "Beaujolais nouveau", from: null, to: null },
  { code: "autre", label: "Autre événement", from: null, to: null },
] as const;
export const occasionLabel = (c: string | null) => OCCASIONS.find((x) => x.code === c)?.label ?? null;

/** Dates proposées pour une occasion à date fixe, la prochaine fois qu'elle a lieu à partir d'aujourd'hui. */
export function suggestedDates(occasion: string, today: string): { from: string; to: string } | null {
  const o = OCCASIONS.find((x) => x.code === occasion);
  if (!o?.from || !o.to) return null;
  const y = Number(today.slice(0, 4));
  const year = `${y}-${o.to}` < today ? y + 1 : y;
  return { from: `${year}-${o.from}`, to: `${year}-${o.to}` };
}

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
export const AVAILABILITY_LABEL: Record<Availability, string> = {
  permanent: "Toute l'année",
  en_cours: "En cours",
  a_venir: "À venir",
  termine: "Terminé",
  inactif: "Désactivé",
};

export interface Request {
  eventDate: string | null;
  guests: number | null;
  budgetTtc: string | null;
}
export interface Match<M> {
  menu: M;
  perPerson: Money;
  total: Money | null;
  withinBudget: boolean | null;
  reasons: string[];
}

/**
 * Menus adaptés à une demande : actifs à la date (ou aujourd'hui sans date), dans la fourchette de convives,
 * catégorie groupe ou événement (les menus de la carte s'ajoutent s'il n'y a rien d'autre).
 * Tri : événement du jour d'abord, puis dans le budget, puis prix le plus proche du budget par personne.
 */
export function matchMenus<M extends MenuLike>(menus: readonly M[], r: Request, today: string): Match<M>[] {
  const day = r.eventDate ?? today;
  const usable = menus
    .filter((m) => {
      const a = availability(m, day);
      return a === "permanent" || a === "en_cours";
    })
    .filter(
      (m) =>
        !r.guests ||
        ((m.minGuests === null || r.guests >= m.minGuests) && (m.maxGuests === null || r.guests <= m.maxGuests)),
    );
  const preferred = usable.filter((m) => m.category !== "carte");
  const pool = preferred.length ? preferred : usable;
  const budgetPer = r.budgetTtc && r.guests ? Money.of(r.budgetTtc).div(String(r.guests)) : null;
  const out = pool.map((menu) => {
    const perPerson = perPersonTtc(menu.lines);
    const total = r.guests ? perPerson.mul(String(r.guests)) : null;
    const withinBudget = r.budgetTtc && total ? total.sub(Money.of(r.budgetTtc)).amount.lte(0) : null;
    const reasons: string[] = [];
    if (menu.category === "evenement" && menu.availableFrom)
      reasons.push(`menu ${occasionLabel(menu.occasion)?.toLowerCase() ?? "d'événement"} disponible à cette date`);
    if (r.guests && (menu.minGuests || menu.maxGuests))
      reasons.push(`prévu pour ${menu.minGuests ?? 1} à ${menu.maxGuests ?? "∞"} personnes`);
    if (withinBudget === true) reasons.push("dans le budget annoncé");
    if (withinBudget === false) reasons.push("au-dessus du budget annoncé");
    return {
      menu,
      perPerson,
      total,
      withinBudget,
      reasons,
      gap: budgetPer ? perPerson.sub(budgetPer).amount.abs() : null,
    };
  });
  const rank = (x: (typeof out)[number]) =>
    (x.menu.category === "evenement" && x.menu.availableFrom ? 0 : 1) * 2 + (x.withinBudget === false ? 1 : 0);
  return out
    .sort(
      (a, b) =>
        rank(a) - rank(b) ||
        (a.gap && b.gap ? a.gap.comparedTo(b.gap) : 0) ||
        a.perPerson.amount.comparedTo(b.perPerson.amount) ||
        a.menu.name.localeCompare(b.menu.name, "fr"),
    )
    .map(({ gap: _g, ...m }) => m);
}

/** Lignes du devis : une ligne par ligne du menu, quantité = convives. */
export function quoteLinesFor(m: Pick<MenuLike, "name" | "lines">, guests: number | null, description: string | null) {
  return m.lines.map((l, i) => ({
    label: i === 0 ? `${m.name} : ${l.label}` : l.label,
    description: (i === 0 ? [description, l.description].filter(Boolean).join("\n") : l.description) || "",
    quantity: String(guests ?? 1),
    unitPriceTtc: l.unitPriceTtc.replace(".", ","),
    vatRate: l.vatRate,
  }));
}
