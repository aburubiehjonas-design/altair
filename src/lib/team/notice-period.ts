/**
 * Préavis et délais selon le motif d'une fin de contrat (C02-236) : rappel affiché avant de saisir le dernier jour, jamais un
 * blocage. Sources lues le 27/12/2026 : convention HCR art. 30 (Code du travail numérique pour la démission et la retraite,
 * fiche-paie.fr pour le licenciement) ; CDD rompu pour un CDI, L1243-2 ; rupture conventionnelle, L1237-13 et L1237-14 ;
 * indemnité de fin de contrat, L1243-8 et L1243-10 ; indemnité de licenciement, Service-Public F987 (la légale dépasse celle de
 * l'art. 32 HCR) et notice du ministère pour la rupture conventionnelle (C02-270). Un accord d'entreprise ou le contrat peut prévoir autre chose. Module pur.
 */
import { addMonths } from "./development";
import { addDays } from "./planning";
import { trialNotice } from "./templates";
import { addWorkingDays, isWorkingDay } from "./working-days";

type Delay = { days: number } | { months: number };
const days = (n: number): Delay => ({ days: n });
const months = (n: number): Delay => ({ months: n });

/** Moins de 6 mois, de 6 mois à 2 ans, 2 ans et plus. */
type Steps = readonly [Delay, Delay, Delay];
const SUPERVISOR: Steps = [days(15), months(1), months(2)];
const NOTICE: Record<string, Record<string, Steps>> = {
  demission: {
    employe: [days(8), days(15), months(1)],
    agent_maitrise: SUPERVISOR,
    cadre: [months(1), months(3), months(3)],
  },
  licenciement: {
    employe: [days(8), months(1), months(2)],
    agent_maitrise: SUPERVISOR,
    cadre: [months(1), months(3), months(3)],
  },
  retraite: {
    employe: [days(8), months(1), months(2)],
    agent_maitrise: SUPERVISOR,
    cadre: [months(1), months(1), months(2)],
  },
};

const fr = (iso: string) => iso.split("-").reverse().join("/");
const label = (d: Delay) => ("days" in d ? `${d.days} jour${d.days > 1 ? "s" : ""}` : `${d.months} mois`);
/** Dernier jour du délai quand la lettre est reçue ce jour-là : il court à partir du lendemain. */
const lastDay = (from: string, d: Delay) =>
  "days" in d ? addDays(from, d.days) : addDays(addMonths(addDays(from, 1), d.months), -1);

export interface EndingContract {
  kind: string;
  category: string;
  cddReason?: string | null;
  startDate: string;
  endDate: string | null;
  /** Dernier jour d'essai noté ; null : pas d'essai au contrat. */
  trialEndDate?: string | null;
  /** Premier jour de l'emploi, contrats enchaînés compris. */
  since: string;
}

/** Préavis conventionnel d'un CDI ; null pour un autre contrat ou un autre motif. */
export function noticePeriod(
  reason: string,
  c: EndingContract,
  today: string,
): { label: string; until: string } | null {
  const steps = c.kind === "cdi" ? NOTICE[reason]?.[c.category] : undefined;
  if (!steps) return null;
  const d = steps[today < addMonths(c.since, 6) ? 0 : today < addMonths(c.since, 24) ? 1 : 2];
  return { label: label(d), until: lastDay(today, d) };
}

/** Mois complets d'ancienneté à la fin du dernier jour. */
function fullMonths(since: string, last: string): number {
  let n = 0;
  while (addMonths(since, n + 1) <= addDays(last, 1)) n++;
  return n;
}

/**
 * Minimum légal en mois de salaire, à la française (« 1,25 ») : 1/4 de mois par année jusqu'à 10 ans, 1/3 au-delà, au prorata des
 * mois complets. Compté en centièmes entiers, sans dépasser la valeur exacte ; aucun montant : ALTAIR ne connaît pas le salaire de référence.
 */
export function severanceMonths(since: string, last: string): string {
  const m = fullMonths(since, last);
  // 1/48 de mois par mois jusqu'au 120e, 1/36 ensuite : sur 144, 3 parts puis 4.
  const cents = Math.floor((100 * (3 * Math.min(m, 120) + 4 * Math.max(0, m - 120))) / 144);
  return `${Math.floor(cents / 100)},${String(cents % 100).padStart(2, "0")}`.replace(/,?0+$/, "") || "0";
}

const severance = (since: string, last: string) =>
  severanceMonths(since, last) === "0"
    ? "à calculer sur le premier mois complet"
    : `au moins ${severanceMonths(since, last)} mois de salaire brut, moins si des arrêts ne comptent pas dans l'ancienneté`;

/** Un délai qui finit un samedi, un dimanche ou un jour férié va jusqu'au premier jour ouvrable suivant. */
function pastWeekend(iso: string): string {
  let day = iso;
  while (!isWorkingDay(day) || new Date(`${day}T12:00:00Z`).getUTCDay() === 6) day = addDays(day, 1);
  return day;
}

/** Contrats à durée déterminée, saison et extra compris. */
const FIXED_TERM: ReadonlySet<string> = new Set(["cdd", "saisonnier", "extra"]);

/**
 * CDD rompu par le salarié pour un CDI (L1243-2) : un jour ouvré par semaine entière du contrat, renouvellements compris, ou de la
 * durée faite sans terme précis ; 2 semaines au plus (Service-Public Entreprendre F31210, lu le 30/12/2026, C02-326).
 */
function fixedTermNotice(c: EndingContract, today: string): { label: string; until: string } {
  const weeks = Math.floor((Date.parse(c.endDate ?? today) - Date.parse(c.startDate) + 86_400_000) / 86_400_000 / 7);
  const n = Math.max(1, weeks);
  if (n >= 10) return { label: "2 semaines", until: addDays(today, 14) };
  let until = today;
  for (let left = n; left > 0;) {
    until = addDays(until, 1);
    if (isWorkingDay(until) && new Date(`${until}T12:00:00Z`).getUTCDay() !== 6) left--;
  }
  const max = addDays(today, 14);
  return { label: `${n} jour${n > 1 ? "s" : ""} ouvré${n > 1 ? "s" : ""}`, until: until < max ? until : max };
}

const BONUS_FREE = new Set(["saisonnier", "usage"]);

/** Phrase à lire avant de choisir le dernier jour ; null quand il n'y a rien à rappeler. */
export function endReasonHint(reason: string, c: EndingContract, today: string): string | null {
  const notice = noticePeriod(reason, c, today);
  if (notice) {
    const more =
      reason === "licenciement"
        ? ` Il est doublé pour un travailleur handicapé, sans dépasser 3 mois. ${
            today < addMonths(c.since, 8)
              ? "Pas d'indemnité légale de licenciement avant 8 mois d'ancienneté."
              : `Indemnité de licenciement : ${severance(c.since, notice.until)}.`
          }`
        : reason === "demission"
          ? " Une dispense accordée à sa demande peut l'écourter."
          : "";
    return `Préavis HCR : ${notice.label}. Lettre reçue aujourd'hui, dernier jour le ${fr(notice.until)}.${more}`;
  }
  if (reason === "faute_grave" || reason === "faute_lourde") return "Pas de préavis pour ce motif.";
  if (reason === "fin_periode_essai") {
    // Présence comptée depuis le début du contrat, congés et arrêts compris (Service-Public F1643, lu le 30/12/2026, C02-327).
    if (c.kind === "apprentissage" || c.kind === "stage" || c.kind === "dirigeant" || today < c.startDate) return null;
    if (c.trialEndDate === null)
      return "Aucune période d'essai notée sur ce contrat : elle n'existe que si elle est écrite.";
    if (c.trialEndDate && c.trialEndDate < today)
      return `Essai noté jusqu'au ${fr(c.trialEndDate)} : il est fini, sauf s'il a été renouvelé ou repoussé par des absences. Ensuite, un autre motif s'applique.`;
    const own = trialNotice(c.startDate, today);
    const theirs = today >= addDays(c.startDate, 8) ? { label: "48 heures", days: 2 } : { label: "24 heures", days: 1 };
    return `Prévenir par écrit : ${own.label} avant si vous rompez l'essai (jusqu'au ${fr(own.until)}), ${theirs.label} si le salarié le rompt (jusqu'au ${fr(addDays(today, theirs.days))}). Ce délai ne prolonge pas l'essai : s'il finit après, la différence est payée.`;
  }
  if (reason === "rupture_conventionnelle") {
    // 15 jours calendaires pour se rétracter, puis 15 jours ouvrables d'instruction. Les deux délais finis un samedi, un dimanche
    // ou un jour férié vont jusqu'au jour ouvrable suivant (R1231-1 et notice de la DREETS Normandie, C02-325).
    const free = pastWeekend(addDays(today, 15));
    const approved = pastWeekend(addWorkingDays(addWorkingDays(free, 1), 15));
    return `15 jours pour se rétracter, puis 15 jours ouvrables d'homologation : signée aujourd'hui, la rupture ne peut pas avoir lieu avant le ${fr(addDays(approved, 1))} environ. Indemnité due même avant 8 mois d'ancienneté : ${severance(c.since, approved)}.`;
  }
  if (!FIXED_TERM.has(c.kind)) return null;
  if (reason === "demission") {
    const { label: length, until } = fixedTermNotice(c, today);
    // Le préavis ne prolonge jamais le contrat : il s'arrête au terme prévu (CA02-97).
    if (c.endDate && until >= c.endDate)
      return `Possible seulement pour une embauche en CDI, à justifier. Préavis : ${length}, mais le contrat finit avant ou ce jour-là : dernier jour le ${fr(c.endDate)}, comme prévu.`;
    return `Possible seulement pour une embauche en CDI, à justifier. Préavis : ${length}, donc dernier jour vers le ${fr(until)} si la lettre est reçue aujourd'hui${length === "2 semaines" ? "" : " (5 jours comptés par semaine, du lundi au vendredi)"}.`;
  }
  if (reason === "fin_cdd")
    return c.kind !== "cdd" || BONUS_FREE.has(c.cddReason ?? "")
      ? "Contrat saisonnier ou d'usage : pas d'indemnité de fin de contrat."
      : "Indemnité de fin de contrat de 10 % à payer avec le dernier bulletin, sauf si un CDI suit ou si le salarié refuse un CDI équivalent.";
  return null;
}
