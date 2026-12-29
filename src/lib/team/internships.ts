/**
 * Contrôles non bloquants d'un stage (C02-256), affichés sur la fiche avec les alertes de contrat. Règles lues le 27/12/2026 sur
 * Service-Public (F32131, F20559) :
 * - 6 mois au plus par année d'enseignement, soit 924 h de présence (art. L124-5 du Code de l'éducation) ;
 * - gratification due au-delà de 2 mois, dès la 309e heure de présence, au moins 15 % du plafond horaire (L124-6) ;
 * - moins de 20 salariés : 3 stagiaires à la fois ; à partir de 20 : 15 % de l'effectif, arrondi au-dessus (R124-10) ;
 * - un tuteur suit 3 stagiaires au plus ;
 * - avant un nouveau stage sur le même poste : le tiers de la durée du stage précédent (L124-11).
 * Les élèves de l'enseignement agricole ont un autre seuil de gratification : la phrase dit de vérifier la convention. Module pur.
 */
import { D } from "@/lib/finance/decimal";
import { pluriel } from "@/lib/format/pluriel";
import { afterMonths } from "./contract-checks";
import { addDays, mondayOf } from "./planning";

/** Gratification horaire minimale, par année. 2027 : plafond horaire inchangé (LégiSocial et ChronoPaie, lus le 27/12/2026). */
const MINIMUM: Readonly<Record<string, string>> = { "2025": "4.35", "2026": "4.50", "2027": "4.50" };
const YEARS = Object.keys(MINIMUM).sort();

/**
 * Part du taux horaire d'un stagiaire soumise aux cotisations (C02-311) : seulement ce qui dépasse la gratification minimale
 * (franchise de 15 % du plafond horaire, L136-1-1 et D242-2-1 du Code de la sécurité sociale). `undefined` : pas un stagiaire.
 * Année hors du tableau : la plus proche connue.
 */
export function internChargedRate(
  c: { kind: string } | null | undefined,
  rate: string | null,
  day: string,
): string | undefined {
  if (c?.kind !== "stage" || rate === null) return undefined;
  const y = day.slice(0, 4);
  const free = MINIMUM[y] ?? MINIMUM[y < YEARS[0]! ? YEARS[0]! : YEARS.at(-1)!]!;
  return D.max(0, new D(rate).minus(free)).toFixed();
}

const MAX_HOURS = 924;
const PAID_FROM_HOURS = 308;

export interface Internship {
  startDate: string;
  endDate: string | null;
  weeklyHours: string | null;
  hourlyRateGross: string | null;
  monthlyGross: string | null;
}

const DAY = 86_400_000;
const daysIn = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY) + 1;
const fr = (iso: string) => iso.split("-").reverse().join("/");
const euros = (v: string) => `${v.replace(".", ",")} €`;

/** Heures de présence estimées : jours du lundi au vendredi, au cinquième de la semaine. Null sans durée hebdomadaire. */
export function presenceHours(from: string, to: string, weeklyHours: string | null): number | null {
  if (!weeklyHours || !new D(weeklyHours).gt(0)) return null;
  let open = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) if (daysIn(mondayOf(d), d) <= 5) open++;
  return new D(weeklyHours).times(open).div(5).round().toNumber();
}

/**
 * Durée et gratification. Le calendrier et les heures doivent dépasser le seuil ensemble : un long stage à temps partiel peut
 * rester sous 924 h, et deux mois pleins comptent parfois un ou deux jours de trop. `seesPay` : la personne lit les salaires,
 * sinon un montant masqué passerait pour une gratification absente.
 */
export function internshipWarnings(c: Internship, today: string, seesPay: boolean): string[] {
  if (!c.endDate || c.endDate < c.startDate) return [];
  const out: string[] = [];
  const hours = presenceHours(c.startDate, c.endDate, c.weeklyHours);
  const beyond = (months: number, limit: number) =>
    c.endDate! >= afterMonths(c.startDate, months) && (hours === null || hours > limit);
  const period = `du ${fr(c.startDate)} au ${fr(c.endDate)}`;
  if (beyond(6, MAX_HOURS))
    out.push(
      `Stage de plus de 6 mois (${period}) : 6 mois au plus par année d'enseignement, soit ${MAX_HOURS} h de présence (art. L124-5 du Code de l'éducation).`,
    );
  if (!seesPay || !beyond(2, PAID_FROM_HOURS)) return out;
  const minimum = MINIMUM[(today < c.startDate ? c.startDate : today > c.endDate ? c.endDate : today).slice(0, 4)];
  const least = minimum ? `, ${euros(minimum)} de l'heure au moins` : "";
  if (!Number(c.hourlyRateGross) && !Number(c.monthlyGross))
    out.push(
      `Stage de plus de 2 mois (${period}) sans gratification notée : elle est due dès la 309e heure de présence${least} (art. L124-6 du Code de l'éducation ; seuil plus élevé pour l'enseignement agricole).`,
    );
  else if (minimum && c.hourlyRateGross && new D(c.hourlyRateGross).gt(0) && new D(c.hourlyRateGross).lt(minimum))
    out.push(
      `Gratification de stage de ${euros(new D(c.hourlyRateGross).toFixed(2))} de l'heure, sous le minimum de ${euros(minimum)} (art. L124-6 du Code de l'éducation).`,
    );
  return out;
}

export interface OtherInternship {
  employeeId: string;
  startDate: string;
  endDate: string | null;
  position: string;
  tutor: string | null;
  sameEstablishment: boolean;
}

/** Stagiaires accueillis en même temps : 3 sous 20 salariés, sinon 15 % de l'effectif arrondi au-dessus. */
export const maxInterns = (employed: number) => (employed < 20 ? 3 : Math.ceil((employed * 15) / 100));
const same = (a: string | null, b: string | null) =>
  !!a?.trim() && a.trim().toLocaleLowerCase("fr") === b?.trim().toLocaleLowerCase("fr");

/** Nombre de stagiaires, nombre par tuteur et délai entre deux stages. `others` : autres stages de la société. */
export function hostWarnings(
  mine: Omit<OtherInternship, "sameEstablishment">,
  others: readonly OtherInternship[],
  employed: number,
): string[] {
  const out: string[] = [];
  const overlaps = (o: OtherInternship) =>
    o.employeeId !== mine.employeeId &&
    o.startDate <= (mine.endDate ?? "9999-12-31") &&
    (o.endDate ?? "9999-12-31") >= mine.startDate;
  /** Le plus de stagiaires présents le même jour pendant ce stage, celui-ci compris. */
  const peak = (list: readonly OtherInternship[]) =>
    Math.max(
      1,
      ...[mine.startDate, ...list.map((o) => o.startDate).filter((d) => d > mine.startDate)].map(
        (day) =>
          1 +
          new Set(list.filter((o) => o.startDate <= day && (o.endDate ?? "9999-12-31") >= day).map((o) => o.employeeId))
            .size,
      ),
    );
  const together = others.filter(overlaps);
  const count = peak(together),
    max = maxInterns(employed);
  if (count > max)
    out.push(
      `${count} stagiaires en même temps dans la société pendant ce stage : ${max} au plus pour ${pluriel(employed, "salarié")} (art. R124-10 du Code de l'éducation).`,
    );
  const tutored = peak(together.filter((o) => same(o.tutor, mine.tutor)));
  if (tutored > 3)
    out.push(`${mine.tutor!.trim()} suit ${tutored} stagiaires en même temps : 3 au plus par tuteur (R124-13).`);
  const before = others
    .filter((o) => o.sameEstablishment && same(o.position, mine.position) && o.endDate && o.endDate < mine.startDate)
    .sort((a, b) => b.endDate!.localeCompare(a.endDate!))[0];
  if (before) {
    const wait = Math.ceil(daysIn(before.startDate, before.endDate!) / 3),
      gap = daysIn(before.endDate!, mine.startDate) - 2;
    if (gap < wait)
      out.push(
        `Stage trop proche du précédent sur le même poste, fini le ${fr(before.endDate!)} : ${gap ? `${pluriel(gap, "jour")} entre les deux` : "aucun jour entre les deux"}, il en faut au moins ${wait}, sauf si le stagiaire précédent est parti de lui-même (art. L124-11 du Code de l'éducation).`,
      );
  }
  return out;
}
