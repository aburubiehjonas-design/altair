/** Menu proposé sur la page publique « Demande de groupe ». */
export type PublicMenu = {
  id: string;
  name: string;
  category: string;
  description: string | null;
  perPerson: string;
  minGuests: number | null;
  maxGuests: number | null;
  availableFrom: string | null;
  availableTo: string | null;
};
const fr = (d: string) => d.split("-").reverse().join("/");

function period(from: string | null, to: string | null): string | null {
  if (from && to) return from === to ? `le ${fr(from)}` : `du ${fr(from)} au ${fr(to)}`;
  if (from) return `à partir du ${fr(from)}`;
  return to ? `jusqu'au ${fr(to)}` : null;
}
function guests(min: number | null, max: number | null): string | null {
  if (min && max) return min === max ? `${min} pers.` : `${min} à ${max} pers.`;
  if (min) return `à partir de ${min} pers.`;
  return max ? `jusqu'à ${max} pers.` : null;
}

/** Prix, dates et nombre de personnes d'un menu, en une ligne ; une borne absente n'est ni cachée ni notée « ∞ » (C04-112). */
export function menuHint(m: PublicMenu): string {
  return [
    `${m.perPerson.replace(".", ",")} € TTC / pers.`,
    period(m.availableFrom, m.availableTo),
    guests(m.minGuests, m.maxGuests),
  ]
    .filter(Boolean)
    .join(" · ");
}

/** « de 10 à 40 personnes », « à partir de 10 personnes » : une borne absente ne donne plus « 10 à plus de » (C04-119). */
export function guestsRange(min: number | null, max: number | null): string {
  if (min && max) return min === max ? `pour ${min} personnes` : `pour ${min} à ${max} personnes`;
  if (min) return `à partir de ${min} personnes`;
  return `pour ${max} personnes au plus`;
}
