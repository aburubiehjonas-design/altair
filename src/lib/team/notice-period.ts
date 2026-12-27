/**
 * Préavis et délais selon le motif d'une fin de contrat (C02-236) : rappel affiché avant de saisir le dernier jour, jamais un
 * blocage. Sources lues le 27/12/2026 : convention HCR art. 30 (Code du travail numérique pour la démission et la retraite,
 * fiche-paie.fr pour le licenciement) ; CDD rompu pour un CDI, L1243-2 ; rupture conventionnelle, L1237-13 et L1237-14 ;
 * indemnité de fin de contrat, L1243-8 et L1243-10. Un accord d'entreprise ou le contrat peut prévoir autre chose. Module pur.
 */
import { addMonths } from "./development";
import { addDays } from "./planning";
import { addWorkingDays } from "./working-days";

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

const BONUS_FREE = new Set(["saisonnier", "usage"]);

/** Phrase à lire avant de choisir le dernier jour ; null quand il n'y a rien à rappeler. */
export function endReasonHint(reason: string, c: EndingContract, today: string): string | null {
  const notice = noticePeriod(reason, c, today);
  if (notice) {
    const more =
      reason === "licenciement"
        ? " Il est doublé pour un travailleur handicapé, sans dépasser 3 mois."
        : reason === "demission"
          ? " Une dispense accordée à sa demande peut l'écourter."
          : "";
    return `Préavis HCR : ${notice.label}. Lettre reçue aujourd'hui, dernier jour le ${fr(notice.until)}.${more}`;
  }
  if (reason === "faute_grave" || reason === "faute_lourde") return "Pas de préavis pour ce motif.";
  if (reason === "rupture_conventionnelle") {
    // 15 jours calendaires pour se rétracter, reportés au jour ouvrable suivant, puis 15 jours ouvrables d'instruction.
    const free = addWorkingDays(addDays(today, 14), 1);
    const approved = addWorkingDays(addWorkingDays(free, 1), 15);
    return `15 jours pour se rétracter, puis 15 jours ouvrables d'homologation : signée aujourd'hui, la rupture ne peut pas avoir lieu avant le ${fr(addDays(approved, 1))} environ.`;
  }
  if (c.kind !== "cdd") return null;
  if (reason === "demission") {
    const worked = c.endDate ?? today;
    const weeks = Math.floor((Date.parse(worked) - Date.parse(c.startDate)) / 86_400_000 / 7);
    const d = days(Math.min(14, Math.max(1, weeks)));
    return `Possible seulement pour une embauche en CDI, à justifier. Préavis : ${label(d)}, donc dernier jour le ${fr(lastDay(today, d))} si la lettre est reçue aujourd'hui.`;
  }
  if (reason === "fin_cdd")
    return BONUS_FREE.has(c.cddReason ?? "")
      ? "Contrat saisonnier ou d'usage : pas d'indemnité de fin de contrat."
      : "Indemnité de fin de contrat de 10 % à payer avec le dernier bulletin, sauf si un CDI suit ou si le salarié refuse un CDI équivalent.";
  return null;
}
