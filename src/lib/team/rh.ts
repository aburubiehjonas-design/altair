/**
 * Sous-menu RH (v0.295, demande du porteur du 08/12/2026) : règles pures, sans base.
 * - `parseSignedHours` : « +3 », « -1h30 », « 1,5 » → minutes signées.
 * - `cpMonthRow` : congés payés d'un salarié vus mois par mois (passé, en cours, à venir : projection).
 * - `watchItems` : ce qui demande une action (fin d'essai, titre de séjour, fin de CDD, visite médicale, CP N-1,
 *   bande d'heures, DPAE, documents à signer). Une alerte n'empêche rien : il planifie librement.
 */
import type { AccidentReport } from "./accident-report";
import { DAY_RATE_WARN, DAY_RATE_YEAR, daysOf } from "@/lib/team/day-rate";
import { extensionText, type TrialExtension } from "./trial-extension";
import { D } from "@/lib/finance/decimal";
import { firstVisitDue } from "./medical-visit";
import { addDays, fmtHours } from "./planning";
import { STUDENT_WARN_HOURS, STUDENT_YEAR_HOURS } from "./student-hours";
import {
  computeCp,
  cpDayValue,
  periodEndOf,
  periodStartOf,
  type LeaveAbsence,
  type LeaveAdjustment,
  type LeaveContract,
  type LeaveUnit,
} from "./leave";

/** Heures signées saisies (« +17 », « -6 », « 1h30 », « -0,5 ») → minutes ; null si illisible. */
export function parseSignedHours(raw: string): number | null {
  const s = raw.trim().replace(/\s+/g, "").replace("−", "-").toLowerCase();
  const m = /^([+-]?)(\d{1,4})(?:(?:h|:)(\d{1,2})?|[.,](\d{1,2}))?h?$/.exec(s);
  if (!m) return null;
  const sign = m[1] === "-" ? -1 : 1;
  const h = Number(m[2]);
  let min = 0;
  if (m[3] !== undefined) {
    min = Number(m[3]);
    if (min >= 60) return null;
  } else if (m[4] !== undefined) min = Math.round((Number(m[4].padEnd(2, "0")) * 60) / 100);
  const total = sign * (h * 60 + min);
  return total === 0 ? null : total;
}

/* ── Congés payés mois par mois ───────────────────────────────────────── */

export const monthEndOf = (month: string) => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};
export const nextMonth = (month: string, n = 1) => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
};

export interface CpMonthRow {
  /** past : mois terminé ; current : mois en cours ; future : projection. */
  when: "past" | "current" | "future";
  eligible: boolean;
  /** Solde N-1 restant (jours). */
  balancePrev: string;
  /** Acquis N à la fin du mois (projection pour le mois en cours et à venir). */
  acquired: string;
  /** CP pris (ou posés) dans le mois. */
  takenInMonth: string;
  /** CP posés après aujourd'hui jusqu'à la fin du mois choisi (mois en cours et à venir), null pour un mois passé. */
  upcoming: string | null;
  /** Mois où tombent les CP posés à venir (« janv. »…). */
  upcomingMonths: string[];
  /** Solde total à la fin du mois. */
  total: string;
  /** Solde projeté au 31/05 de la période en cours (acquisition complète et CP déjà posés). */
  projectedPeriodEnd: string;
  /** Solde N-1 invraisemblable, à confirmer avec le bulletin (voir `CpCounters.toConfirm`). */
  toConfirm: boolean;
  periodEnd: string;
}

const fix = (d: D) => d.toDecimalPlaces(2).toFixed(2);
const ZERO = new D(0);
const MONTHS_SHORT = [
  "janv.",
  "févr.",
  "mars",
  "avr.",
  "mai",
  "juin",
  "juil.",
  "août",
  "sept.",
  "oct.",
  "nov.",
  "déc.",
];
export const monthShort = (month: string) => MONTHS_SHORT[Number(month.slice(5, 7)) - 1]!;

export function cpMonthRow(input: {
  contracts: readonly LeaveContract[];
  absences: readonly LeaveAbsence[];
  adjustments: readonly LeaveAdjustment[];
  unit: LeaveUnit;
  today: string;
  month: string;
}): CpMonthRow {
  const { contracts, absences, adjustments, unit, today, month } = input;
  const first = `${month}-01`,
    last = monthEndOf(month),
    curMonth = today.slice(0, 7);
  const cpIn = (from: string, to: string) =>
    absences
      .filter((a) => a.kind === "conge_paye" && a.date >= from && a.date <= to)
      .reduce((t, a) => t.plus(cpDayValue(a, unit)), ZERO);
  /**
   * Compteurs le lendemain du dernier jour d'un mois, avec ce qui est déjà connu : le même calcul que ce jour-là, donc la
   * projection tombe juste (C02-321). Une reprise datée plus tard n'est pas encore comptée.
   */
  const after = (end: string, corrections: string) =>
    computeCp({
      contracts,
      absences: absences.filter((a) => a.date <= end),
      adjustments: adjustments.filter((a) => a.date <= corrections),
      unit,
      today: addDays(end, 1),
    });
  const now = computeCp({ contracts, absences, adjustments, unit, today });
  // Projection au 31/05 de la période en cours : acquis restant (plafonné, arrondi) et CP déjà posés jusqu'à cette date.
  const pEnd = periodEndOf(periodStartOf(today));
  const projected = after(pEnd, today).total;
  if (month < curMonth) {
    const c = after(last, last);
    // Mai fini : le compteur du 1er juin a déjà tout reporté en N-1, on lit la période qui vient de se fermer (C02-322).
    const ended = last === periodEndOf(periodStartOf(last)) ? c.periods.at(-2) : undefined;
    return {
      when: "past",
      eligible: c.eligible,
      balancePrev: ended ? fix(new D(ended.availablePrev).minus(ended.takenFromPrev)) : c.balancePrev,
      acquired: ended?.acquired ?? c.acquiredCur,
      takenInMonth: fix(cpIn(first, last)),
      upcoming: null,
      upcomingMonths: [],
      total: c.total,
      projectedPeriodEnd: projected,
      toConfirm: c.toConfirm,
      periodEnd: pEnd,
    };
  }
  const then = after(last, today);
  // Fin mai : l'année de congés se ferme ce jour-là, son acquis est celui de la période qui s'achève.
  const acquired = new D(last === pEnd ? (then.periods.at(-2)?.acquired ?? "0") : then.acquiredCur);
  const upcomingDays = absences.filter((a) => a.kind === "conge_paye" && a.date > today && a.date <= last);
  const upcoming = upcomingDays.reduce((t, a) => t.plus(cpDayValue(a, unit)), ZERO);
  const months = [...new Set(upcomingDays.filter((a) => !cpDayValue(a, unit).isZero()).map((a) => a.date.slice(0, 7)))]
    .sort()
    .map(monthShort);
  // Après le 31/05, ce qui reste de l'année finie devient le solde N-1 ; de même après un départ suivi d'une réembauche.
  const turned = last > pEnd || then.settledOn !== now.settledOn;
  const balancePrev = turned ? fix(new D(then.total).plus(upcoming).minus(acquired)) : now.balancePrev;
  return {
    when: month === curMonth ? "current" : "future",
    eligible: now.eligible,
    balancePrev,
    acquired: fix(acquired),
    takenInMonth: fix(cpIn(first, last)),
    upcoming: fix(upcoming),
    upcomingMonths: months,
    total: then.total,
    projectedPeriodEnd: projected,
    toConfirm: now.toConfirm,
    periodEnd: pEnd,
  };
}

/** Mois proposés : 3 mois passés, le mois en cours, puis jusqu'au 31/05 de la période (au moins 2 mois à venir). */
export function cpMonthChoices(today: string): string[] {
  const cur = today.slice(0, 7),
    end = periodEndOf(periodStartOf(today)).slice(0, 7);
  const out: string[] = [];
  for (let m = nextMonth(cur, -3); m <= end || out.length < 6; m = nextMonth(m)) out.push(m);
  return out;
}

/* ── À surveiller ─────────────────────────────────────────────────────── */

export type WatchSeverity = "rouge" | "orange" | "bleu";
export interface WatchItem {
  key: string;
  severity: WatchSeverity;
  title: string;
  detail: string;
  href: string;
  action: string;
  date?: string;
  /** Salariés concernés, pour le rappel par notification (C16-112). `since` : date qui distingue deux rappels sans `date`. */
  who?: { id: string; name: string; since?: string }[];
  /** Gestes séparés d'une ligne regroupée (salariés, journées, pointages) : la durée annoncée sur l'accueil les compte. */
  n?: number;
}

export interface WatchEmployee {
  id: string;
  name: string;
  position: string | null;
  /** Contrat (ou dernier avenant) en cours. */
  contract: { kind: string; startDate: string; endDate: string | null; trialEndDate: string | null } | null;
  /** Fin d'essai repoussée par les absences (C02-239). */
  trialExtended?: TrialExtension | null;
  /** Début du premier contrat (ancienneté). */
  hiredOn: string | null;
  /** Contrats qui commencent (racines) sans DPAE enregistrée. */
  dpaeMissing: boolean;
  /** Premier jour du contrat sans DPAE : passé, la déclaration est en retard et l'alerte le dit. */
  dpaeHireDate?: string | null;
  workPermitExpiry: string | null;
  /** v0.326 : une autorisation de travail est marquée « pas encore reçue » (et aucune autre n'est valable aujourd'hui). */
  workPermitPending?: boolean;
  /** Étudiant étranger : minutes faites depuis le début de son année de 964 heures (R5221-26, C02-235). */
  studentYear?: { since: string; minutes: number } | null;
  /** Forfait en jours : demi-journées travaillées depuis le 1er janvier (C02-269). */
  dayRateHalves?: number;
  medicalVisitDate: string | null;
  medicalVisitNextDue: string | null;
  /** CDD commencé sans contrat signé, envoyé ni déposé (L1242-13, C02-226) : premier jour et dernier jour pour le remettre. */
  unsignedCdd?: { startedOn: string; before: string } | null;
  /** Embauche à venir d'un salarié avec un titre de séjour : dernier jour pour interroger la préfecture (R5221-41, C02-228). */
  permitCheck?: { startsOn: string; before: string } | null;
  /** Date de naissance : avant 18 ans, la visite se fait avant le premier jour (C. trav. R4624-18). */
  birthDate?: string | null;
  /** Embauche à venir d'un mineur sans visite enregistrée : son premier jour. */
  minorStartsOn?: string | null;
  /** Visite de reprise encore à passer après une longue absence ou une maternité (R4624-31, C02-224). */
  returnVisit?: { returnOn: string; before: string } | null;
  /** Documents envoyés pour signature, en attente. */
  pendingSignatures: number;
  /** Lettre de rupture d'essai envoyée, sans date de fin au contrat (C02-158) : jour de l'envoi. */
  trialBrokenOn?: string | null;
  /** Solde CP N-1 (jours) ; null si pas de droit. */
  cpPrevBalance: string | null;
  /** Reliquat invraisemblable, sans reprise saisie : à confirmer avec le bulletin, jamais annoncé comme « à solder ». */
  cpToConfirm?: boolean;
  /** Bande d'heures : solde prévu au 31/12 après report (minutes), null si la bande est désactivée. */
  bankYearEnd: number | null;
  /** Reprise après un arrêt maladie ou accident depuis un mois au plus (loi 2024-364, RH-11). */
  sickReturn?: { to: string; informBy: string } | null;
  /** Accident du travail ou de trajet commencé depuis une semaine au plus (C02-271) ; réservé à qui voit les motifs d'absence. */
  accident?: AccidentReport | null;
  /** Visite de mi-carrière à demander cette année (L4624-2-2, C02-272). */
  midCareer?: boolean;
  /** Jours de fractionnement à vérifier (L3141-23, C02-225). */
  splitDays?: number;
  /** Aucun congé de 12 jours ouvrables de suite pris ni posé depuis le 1er mai (L3141-19, C02-243). */
  longLeaveMissing?: boolean;
  /** Fériés de l'an dernier travaillés ou garantis, sans récupération posée (HCR art. 11, C02-229), en demi-journées. */
  holidayDueHalves?: number;
}

const daysBetween = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
/** « 03/01 », avec l'année si elle n'est pas celle de `today` : une DPAE oubliée depuis un an se lisait « embauché le 30/12 » le 28 décembre (C16-294). */
export const frShort = (iso: string, today?: string) =>
  `${iso.slice(8, 10)}/${iso.slice(5, 7)}${today && today.slice(0, 4) !== iso.slice(0, 4) ? `/${iso.slice(0, 4)}` : ""}`;
export const frDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const inDays = (n: number) => (n === 0 ? "aujourd'hui" : n === 1 ? "demain" : n < 0 ? `il y a ${-n} j` : `dans ${n} j`);
const plural = (n: number, w: string) => `${n} ${w}${n > 1 ? "s" : ""}`;
/** Six noms au plus, puis « et N autres » : une équipe de 40 ne remplit pas l'écran. */
const names = (l: { name: string }[]) =>
  l
    .slice(0, 6)
    .map((x) => x.name)
    .join(", ") + (l.length > 6 ? ` et ${plural(l.length - 6, "autre")}` : "");
const daysFr = (v: D) => `${v.toDecimalPlaces(1).toString().replace(".", ",")} j`;

/** Lignes d'un salarié : essai, titre de séjour, fin et remise du contrat, DPAE. */
function employeeItems(e: WatchEmployee, today: string, sensitive: boolean): WatchItem[] {
  return [...trialItems(e, today), ...(sensitive ? permitItems(e, today) : []), ...contractItems(e, today)];
}

const ficheOf = (id: string) => `/equipe/${id}`;

function trialItems(e: WatchEmployee, today: string): WatchItem[] {
  const out: WatchItem[] = [];
  const c = e.contract,
    who = { id: e.id, name: e.name };
  if (e.trialBrokenOn)
    out.push({
      key: `rupture-essai-${e.id}`,
      severity: "rouge",
      title: "Rupture d'essai : date de fin à saisir",
      date: e.trialBrokenOn,
      detail: `${e.name} · lettre envoyée le ${frShort(e.trialBrokenOn, today)}, contrat toujours ouvert : planning et paie le comptent encore`,
      who: [who],
      href: `${ficheOf(e.id)}?onglet=contrats`,
      action: "Contrat",
    });
  else if (c?.trialEndDate && (e.trialExtended?.end ?? c.trialEndDate) >= today) {
    // Rappel à la fin d'origine d'abord : décider avant elle reste toujours possible. Passée, la fin repoussée la remplace.
    const x = e.trialExtended;
    const on = c.trialEndDate >= today ? c.trialEndDate : x!.end;
    const n = daysBetween(today, on);
    if (n <= 15)
      out.push({
        key: `essai-${e.id}`,
        severity: n <= 7 ? "rouge" : "orange",
        title: "Fin de période d'essai",
        date: on,
        detail: `${e.name}${e.position ? `, ${e.position}` : ""} · le ${frShort(on, today)} (${inDays(n)})${x ? ` · ${on === c.trialEndDate ? extensionText(x) : `${x.days} jour${x.days > 1 ? "s" : ""} d'absence compris`}` : ""}`,
        who: [who],
        href: ficheOf(e.id),
        action: "Fiche",
      });
  }
  return out;
}

/** Titre de séjour et autorisation de travail : données réservées. */
function permitItems(e: WatchEmployee, today: string): WatchItem[] {
  const out: WatchItem[] = [];
  const who = { id: e.id, name: e.name };
  if (e.workPermitExpiry) {
    const n = daysBetween(today, e.workPermitExpiry);
    if (n <= 60)
      out.push({
        key: `sejour-${e.id}`,
        severity: n <= 30 ? "rouge" : "orange",
        title: "Titre de séjour",
        date: e.workPermitExpiry,
        detail: `${e.name} · ${n < 0 ? "expiré le" : "expire le"} ${frDate(e.workPermitExpiry)}`,
        who: [who],
        href: ficheOf(e.id),
        action: "Fiche",
      });
  }
  if (e.permitCheck)
    out.push({
      key: `titre_prefecture-${e.id}`,
      severity: "orange",
      title: "Titre de séjour à faire vérifier par la préfecture",
      date: e.permitCheck.before,
      detail: `${e.name} · embauche le ${frShort(e.permitCheck.startsOn, today)}, demande à envoyer au plus tard le ${frShort(e.permitCheck.before, today)}, sauf inscription à France Travail`,
      who: [who],
      href: ficheOf(e.id),
      action: "Fiche",
    });
  if (e.workPermitPending)
    out.push({
      key: `autorisation-${e.id}`,
      severity: "rouge",
      title: "Autorisation de travail non reçue",
      detail: `${e.name} · à recevoir avant de le faire travailler`,
      who: [who],
      href: `${ficheOf(e.id)}?modifier=1`,
      action: "Fiche",
    });
  return out;
}

function contractItems(e: WatchEmployee, today: string): WatchItem[] {
  const out: WatchItem[] = [];
  const c = e.contract,
    who = { id: e.id, name: e.name };
  if (
    c?.endDate &&
    (c.kind === "cdd" || c.kind === "saisonnier" || c.kind === "apprentissage" || c.kind === "professionnalisation") &&
    c.endDate >= today
  ) {
    const n = daysBetween(today, c.endDate);
    if (n <= 30)
      out.push({
        key: `cdd-${e.id}`,
        severity: "orange",
        title: c.kind === "cdd" ? "Fin de CDD" : "Fin de contrat",
        date: c.endDate,
        detail: `${e.name}${e.position ? `, ${e.position}` : ""} · le ${frShort(c.endDate, today)} · renouveler ou certificat de travail`,
        who: [who],
        href: `${ficheOf(e.id)}?onglet=contrats`,
        action: "Contrat",
      });
  }
  if (e.accident)
    out.push({
      key: `accident-${e.id}`,
      severity: e.accident.urgent ? "rouge" : "orange",
      title: "Accident à déclarer à l'Assurance Maladie",
      date: e.accident.from,
      detail: `${e.name} · arrêt depuis le ${frShort(e.accident.from, today)} : déclaration sur net-entreprises.fr dans les 48 h après l'avoir appris, hors dimanches et jours fériés, si ce n'est pas déjà fait`,
      who: [who],
      href: `${ficheOf(e.id)}?onglet=temps`,
      action: "Fiche",
    });
  if (e.unsignedCdd) {
    const { startedOn, before } = e.unsignedCdd;
    out.push({
      key: `contrat_remis-${e.id}`,
      severity: before < today ? "rouge" : "orange",
      title: before < today ? "Contrat à durée déterminée pas encore remis" : "Contrat à durée déterminée à remettre",
      date: before,
      detail: `${e.name} · en poste depuis le ${frShort(startedOn, today)}, à remettre au plus tard le ${frShort(before, today)} : l'envoyer pour signature, ou ranger l'exemplaire signé dans ses documents`,
      who: [who],
      href: `${ficheOf(e.id)}?onglet=contrats`,
      action: "Contrat",
    });
  }
  if (e.dpaeMissing)
    out.push({
      key: `dpae-${e.id}`,
      severity: "rouge",
      title: "DPAE non enregistrée",
      detail:
        e.dpaeHireDate && e.dpaeHireDate <= today
          ? `${e.name} · en poste depuis le ${frShort(e.dpaeHireDate, today)} · à déclarer, ou à noter si c'est déjà fait`
          : `${e.name} · à déclarer avant l'embauche${e.dpaeHireDate ? ` du ${frShort(e.dpaeHireDate, today)}` : ""}`,
      who: [{ ...who, since: e.dpaeHireDate ?? undefined }],
      href: `${ficheOf(e.id)}?onglet=contrats#dpae`,
      action: "Contrat",
    });
  if (e.contract && (e.dayRateHalves ?? 0) >= DAY_RATE_WARN * 2) {
    const halves = e.dayRateHalves!,
      over = halves > DAY_RATE_YEAR * 2;
    out.push({
      key: `forfait_jours-${e.id}`,
      severity: over ? "orange" : "bleu",
      title: over ? `Forfait jours : plus de ${DAY_RATE_YEAR} jours` : "Forfait jours : plafond bientôt atteint",
      detail: `${e.name} · ${daysOf(halves)} jours travaillés depuis le 1er janvier, sur ${DAY_RATE_YEAR} au plus. ${
        over
          ? "Au-delà, il faut un accord écrit du salarié et une majoration d'au moins 10 %"
          : "Prévoyez ses repos jusqu'au 31 décembre"
      }`,
      who: [who],
      href: `${ficheOf(e.id)}?onglet=temps`,
      action: "Fiche",
    });
  }
  // Entretien professionnel retiré du suivi à la demande du porteur (15/12/2026) : plus d'alerte ni de page ; données gardées.
  return out;
}

/** Visites médicales et heures des étudiants étrangers : données réservées. */
function healthItems(list: readonly WatchEmployee[], today: string): WatchItem[] {
  const out: WatchItem[] = [];
  // Visite d'information et de prévention : délais et salariés concernés dans `firstVisitDue`. Audit RH du 21/12
  // (RH-01) : sans visite enregistrée, l'alerte restait seulement pendant ces 3 mois et disparaissait au moment précis où la
  // visite devenait en retard. Le délai passé, elle passe en rouge, « en retard ».
  const noVisit = (e: WatchEmployee) =>
    e.contract && !e.medicalVisitDate && !e.medicalVisitNextDue && e.hiredOn
      ? firstVisitDue({ hiredOn: e.hiredOn, kind: e.contract.kind, birthDate: e.birthDate, on: today })
      : null;
  const late = list.filter(
    (e) => e.contract && ((e.medicalVisitNextDue && e.medicalVisitNextDue < today) || noVisit(e)?.late),
  );
  const visits = list.filter(
    (e) =>
      !late.includes(e) &&
      e.contract &&
      ((e.medicalVisitNextDue && daysBetween(today, e.medicalVisitNextDue) <= 30) || noVisit(e)),
  );
  for (const e of list)
    if (e.minorStartsOn)
      out.push({
        key: `visite-mineur-${e.id}`,
        severity: "orange",
        title: "Visite médicale avant l'embauche",
        detail: `${e.name} · moins de 18 ans : la visite se fait avant le premier jour, le ${frShort(e.minorStartsOn, today)}`,
        who: [{ id: e.id, name: e.name, since: e.minorStartsOn }],
        href: `${ficheOf(e.id)}#sante`,
        action: "Voir",
      });
  for (const e of list)
    if (e.contract && e.studentYear && e.studentYear.minutes >= STUDENT_WARN_HOURS * 60) {
      const { since, minutes } = e.studentYear;
      const over = minutes > STUDENT_YEAR_HOURS * 60;
      out.push({
        key: `etudiant_heures-${e.id}`,
        severity: over ? "rouge" : "orange",
        title: over
          ? `Étudiant étranger : plus de ${STUDENT_YEAR_HOURS} h`
          : "Étudiant étranger : heures bientôt épuisées",
        detail: `${e.name} · ${fmtHours(minutes)} faites ici depuis le ${frDate(since)}. Sans autorisation de travail : ${STUDENT_YEAR_HOURS} h par an au plus, tous employeurs compris`,
        who: [{ id: e.id, name: e.name, since }],
        href: ficheOf(e.id),
        action: "Fiche",
      });
    }
  for (const e of list)
    if (e.contract && e.returnVisit) {
      const { returnOn, before } = e.returnVisit;
      const tooLate = before < today;
      out.push({
        key: `visite_reprise-${e.id}`,
        severity: tooLate ? "rouge" : "orange",
        title: tooLate ? "Visite de reprise en retard" : "Visite de reprise à demander",
        date: before,
        detail: `${e.name} · ${returnOn > today ? "retour prévu" : "de retour"} le ${frShort(returnOn, today)} : visite auprès du service de santé au travail avant le ${frShort(before, today)}, puis date à noter sur sa fiche`,
        who: [{ id: e.id, name: e.name, since: returnOn }],
        href: `${ficheOf(e.id)}#sante`,
        action: "Voir",
      });
    }
  if (late.length)
    out.push({
      key: "visites-retard",
      n: late.length,
      severity: "rouge",
      title: "Visite médicale en retard",
      detail: `${plural(late.length, "salarié")} sans visite à jour (${names(late)}) : à convoquer auprès du service de santé au travail`,
      who: late.map((e) => ({ id: e.id, name: e.name, since: e.medicalVisitNextDue ?? e.hiredOn ?? undefined })),
      href: late.length === 1 ? `${ficheOf(late[0]!.id)}#sante` : "/equipe",
      action: "Voir",
    });
  if (visits.length)
    out.push({
      key: "visites",
      n: visits.length,
      severity: "orange",
      title: "Visite médicale",
      detail: `${plural(visits.length, "salarié")} à convoquer (${names(visits)})`,
      href: visits.length === 1 ? `${ficheOf(visits[0]!.id)}#sante` : "/equipe",
      action: "Voir",
    });
  // Une autre visite est déjà réclamée : les deux peuvent se faire ensemble, un seul rappel suffit.
  const mid = list.filter((e) => e.contract && e.midCareer && !late.includes(e) && !visits.includes(e));
  if (mid.length)
    out.push({
      key: "mi-carriere",
      n: mid.length,
      severity: "bleu",
      title: "Visite médicale de mi-carrière",
      detail: `${plural(mid.length, "salarié")} (${names(mid)}) : 45 ans cette année, à demander au service de santé au travail avant le 31/12, sauf si elle a eu lieu avec une visite des deux dernières années`,
      href: mid.length === 1 ? `${ficheOf(mid[0]!.id)}#sante` : "/equipe",
      action: "Voir",
    });
  return out;
}

/** Congés : retour d'arrêt, fractionnement, congé principal, fériés dus, soldes. `at` : restaurant affiché. */
function leaveItems(list: readonly WatchEmployee[], today: string, at: string): WatchItem[] {
  const out: WatchItem[] = [];
  for (const e of list)
    if (e.contract && e.sickReturn)
      out.push({
        key: `retour-arret-${e.id}`,
        severity: "orange",
        title: `${e.name} : congés à lui indiquer après son arrêt`,
        detail: `Reprise après un arrêt fini le ${frShort(e.sickReturn.to, today)} · nombre de jours et date limite de report (15 mois) à lui donner avant le ${frShort(e.sickReturn.informBy, today)}`,
        href: `/equipe/conges/${e.id}#retour-arret`,
        action: "Congés",
        date: e.sickReturn.informBy,
      });
  // Au mois de mai, la période où ces jours se gagnent vient de finir : le nombre ne bouge plus.
  const split = today.slice(5, 7) === "05" ? list.filter((e) => e.contract && e.splitDays) : [];
  if (split.length)
    out.push({
      key: "fractionnement",
      n: split.length,
      severity: "bleu",
      title: "Jours de fractionnement à vérifier",
      detail: `${plural(split.length, "salarié")} (${names(split)}) : 1 ou 2 jours de congés en plus, sauf accord d'entreprise ou renonciation écrite`,
      href: split.length === 1 ? `/equipe/conges/${split[0]!.id}#fractionnement` : `/equipe/conges${at}`,
      action: "Congés",
    });
  const long = list.filter((e) => e.contract && e.longLeaveMissing);
  if (long.length)
    out.push({
      key: "conge-principal",
      n: long.length,
      severity: today.slice(5, 7) === "10" ? "orange" : "bleu",
      title: "Deux semaines de congés de suite à prévoir",
      detail: `${plural(long.length, "salarié")} (${names(long)}) : aucun congé de 12 jours ouvrables de suite pris ni posé depuis le 1er mai, à prendre avant le 31/10 sauf accord d'entreprise`,
      href: long.length === 1 ? `/equipe/conges/${long[0]!.id}` : `/equipe/conges${at}`,
      action: "Congés",
    });
  // Le compte des fériés se vérifie en fin d'année ; ce qui reste se prend avant le 30 juin, puis se paie.
  const owed = ["01", "06"].includes(today.slice(5, 7)) ? list.filter((e) => e.contract && e.holidayDueHalves) : [];
  if (owed.length)
    out.push({
      key: "feries-a-verifier",
      n: owed.length,
      severity: "bleu",
      title: `Jours fériés de ${Number(today.slice(0, 4)) - 1} à vérifier`,
      detail: `${plural(owed.length, "salarié")} (${names(owed)}) : information écrite à donner, puis repos à prendre avant le 30/06 ou jours à payer, sauf s'ils l'ont déjà été`,
      href: owed.length === 1 ? `/equipe/conges/${owed[0]!.id}#feries` : `/equipe/conges${at}`,
      action: "Congés",
    });
  const doubtful = list.filter((e) => e.contract && e.cpToConfirm);
  if (doubtful.length)
    out.push({
      key: "cp-a-confirmer",
      n: doubtful.length,
      severity: "orange",
      title: "Soldes de congés à confirmer",
      detail: `${plural(doubtful.length, "salarié")} avec plus d'une année de reliquat (${names(doubtful)}) : reprendre les soldes du dernier bulletin`,
      href: doubtful.length === 1 ? `/equipe/conges/${doubtful[0]!.id}#solde-bulletin` : `/equipe/conges${at}`,
      action: "Congés",
    });
  const cpLeft = list.filter((e) => e.contract && !e.cpToConfirm && e.cpPrevBalance && new D(e.cpPrevBalance).gt(0));
  if (cpLeft.length) {
    const sum = cpLeft.reduce((t, e) => t.plus(e.cpPrevBalance!), ZERO);
    const end = periodEndOf(periodStartOf(today));
    out.push({
      key: "cp-n1",
      n: cpLeft.length,
      // À cinq mois de la date limite, rien ne presse : l'accueil l'annonçait « cette semaine » en décembre (C08-262).
      severity: end <= addDays(today, 60) ? "orange" : "bleu",
      title: `CP N-1 à solder avant le ${frShort(end, today)}`,
      detail: `${plural(cpLeft.length, "salarié")} · ${daysFr(sum)} au total`,
      href: `/rh/conges${at}`,
      action: "Congés",
    });
  }
  return out;
}

function bankAndSignatureItems(
  list: readonly WatchEmployee[],
  today: string,
  at: string,
  yearEndBank: boolean,
): WatchItem[] {
  const out: WatchItem[] = [];
  if (yearEndBank) {
    const bank = list.filter((e) => e.bankYearEnd !== null && Math.abs(e.bankYearEnd) >= 30);
    if (bank.length)
      out.push({
        key: "bande",
        n: bank.length,
        severity: today.slice(5) >= "12-15" ? "orange" : "bleu",
        title: "Bande d'heures ≠ 0 au 31/12",
        detail: `${plural(bank.length, "salarié")} · à remettre à 0 ou reporter`,
        href: `/rh/bande-heures${at}`,
        action: "Bande",
      });
  }
  const unsigned = list.filter((e) => e.pendingSignatures > 0);
  const waiting = unsigned.reduce((n, e) => n + e.pendingSignatures, 0);
  if (waiting)
    out.push({
      key: "signatures",
      n: waiting,
      severity: "bleu",
      title: "Documents non signés",
      detail: `${plural(waiting, "document")} en attente (${names(unsigned)})`,
      // Pas de page « signatures » : la fiche de la personne, ou l'équipe quand il y en a plusieurs (noms dans le détail).
      href: unsigned.length === 1 ? `${ficheOf(unsigned[0]!.id)}?onglet=documents` : "/equipe",
      action: "Voir",
    });
  return out;
}

/**
 * Alertes RH du jour. `sensitive` : titre de séjour et visite médicale (données réservées, ADR-095).
 * `yearEndBank` : à partir du 1er novembre, une bande d'heures non soldée au 31/12 est signalée.
 */
export function watchItems(
  list: readonly WatchEmployee[],
  today: string,
  opts: { sensitive: boolean; yearEndBank: boolean; establishmentId?: string },
): WatchItem[] {
  // Ces pages montrent un seul restaurant : sans lui dans l'adresse, elles ouvraient le premier du compte (C08-176).
  const at = opts.establishmentId ? `?e=${opts.establishmentId}` : "";
  return sortWatchItems([
    ...list.flatMap((e) => employeeItems(e, today, opts.sensitive)),
    ...(opts.sensitive ? healthItems(list, today) : []),
    ...leaveItems(list, today, at),
    ...bankAndSignatureItems(list, today, at, opts.yearEndBank),
  ]);
}

const WATCH_RANK: Record<WatchSeverity, number> = { rouge: 0, orange: 1, bleu: 2 };
/** Rouge, puis orange, puis bleu ; à gravité égale, la date la plus proche d'abord. */
export const sortWatchItems = (items: WatchItem[]) =>
  items.sort((a, b) => WATCH_RANK[a.severity] - WATCH_RANK[b.severity] || (a.date ?? "9").localeCompare(b.date ?? "9"));

/** Taux d'absentéisme (maladie, accident du travail ou de trajet, maladie professionnelle) en % à 1 décimale, null sans base. */
export const SICKNESS_KINDS = new Set(["maladie", "accident_travail", "accident_trajet", "maladie_pro"]);
export function absenteeismRate(absentHalfDays: number, contractDays: number): string | null {
  if (contractDays <= 0) return null;
  // Demi-journées / (jours × 2), en pour mille arrondi puis affiché en % à une décimale, sans flottant cumulé.
  const perMille = Math.round((absentHalfDays * 1000) / (contractDays * 2));
  return `${Math.floor(perMille / 10)},${perMille % 10} %`;
}
