/** Fin de mois : la ligne d'un salarié, en textes, telle que la comptable la reçoit (fonctions pures). */

import { lesJours } from "@/lib/format/pluriel";
import { contractKindLabel } from "@/lib/team/hr";
import { cpCounted, type LeaveUnit } from "@/lib/team/leave";
import { absenceShort } from "@/lib/team/planning";
import { daysOf } from "@/lib/team/day-rate";
import { isEmployment, movesBetween } from "@/lib/team/embauches";
import { decimalHours } from "@/lib/team/payroll";
import { absenceDays, type VariableKey } from "@/lib/team/month-close";
import { fmtAmount, fmtCents } from "@/lib/services/team/payroll-deductions";
import { transportLabel } from "@/lib/services/team/employee-file";
import { type MonthData } from "@/lib/services/finance/month-close-lectures";
import { fullName } from "@/lib/services/finance/month-close-commun";

const hh = (min: number) => (min ? decimalHours(min) : "");
const fr = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
/** Centimes entiers à partir d'un montant décimal en chaîne, sans flottant. */
const cents = (v: string) => {
  const [i, f = ""] = v.split(".");
  return BigInt(i!) * 100n + BigInt((f + "00").slice(0, 2));
};

/** « Entrée le 05/12 », ou « Entrées les 05/12, 12/12 et 20/12 » pour un extra revenu dans le mois (C12-227). */
const moveText = (one: string, days: readonly string[]) =>
  days.length > 0 && `${one}${days.length > 1 ? "s" : ""} ${lesJours(days.map(fr))}`;

/** Ce qui compte ce mois-ci pour un salarié : contrat, mouvements, montants dus et rattachement. */
export function employeeMonth(data: MonthData, id: string) {
  const { first, last, p, staff, ded, bonuses, moved, byEmp, transports, health, homeIds, passText } = data;
  const away = moved.find((e) => e.id === id);
  const emp = staff.find((e) => e.id === id) ?? away;
  const r = p.rows.find((x) => x.employee.id === id);
  const own = byEmp(id);
  const mv = {
    ...movesBetween(own, first, last),
    amendments: own.filter((c) => c.amendsId && c.startDate >= first && c.startDate <= last),
  };
  const current = own.filter((c) => c.startDate <= last && (!c.endDate || c.endDate >= first)).at(-1) ?? null;
  // Une saisie « jusqu'à nouvel ordre » s'arrête avec le contrat : sans salaire, rien à retenir (C02-034).
  const left = own.length > 0 && !current && !r;
  const due = ded.get(id);
  const d = due && left ? { ...due, saisie: 0n } : due;
  const myBonuses = bonuses.filter((b) => b.employeeId === id);
  // Comme les titres vérifiés : un seul remboursement, par l'établissement de rattachement (C02-055). Un salarié prêté
  // l'avait dans l'export des deux restaurants.
  const atHome = homeIds.includes(id);
  const myTransport = atHome ? transports.filter((t) => t.employeeId === id) : [];
  // Même règle pour la mutuelle : la part du salarié prêté partait dans les deux fichiers, donc retenue deux fois (C02-193).
  const myHealth = health.filter((h) => h.employeeId === id).at(-1);
  const myPass = passText.get(id);
  const hasMoney = Boolean(
    d?.acompte || d?.saisie || myBonuses.length || myPass?.text || (own.length && myTransport.length),
  );
  // Un salarié apparaît s'il a des heures ou absences, un mouvement, un montant à verser, ou un contrat en cours dans le
  // mois (audit RH 21/12, RH-04 : un salarié sous contrat sans aucune heure ni absence est payé quand même ; il garde sa
  // ligne et il est signalé, au lieu de disparaître du fichier).
  const underContract = Boolean(current && current.kind !== "dirigeant");
  if (!r && !mv.entries.length && !mv.exits.length && !mv.amendments.length && !hasMoney && !underContract) return null;
  /** Sous contrat, ni heure ni absence : signalé (RH-04). */
  const idle = Boolean(!r && underContract && emp && !away && !emp.archivedAt);
  const name = r?.employee.name ?? (emp ? fullName(emp) : "Salarié");
  const team = r?.employee.team ?? emp?.team ?? "";
  return {
    id,
    name,
    team,
    idle,
    r,
    own,
    mv,
    current,
    d,
    myBonuses,
    atHome,
    myTransport,
    myHealth,
    myPass,
    underContract,
  };
}

/**
 * Montant mensuel qui ne vaut qu'une partie du mois (C12-186). Un abonnement passé de 40 € à 45 € le 15 partait en deux
 * montants entiers, sans date : la comptable pouvait verser les deux.
 */
function partOfMonth(t: { startDate: string; endDate: string | null }, first: string, last: string) {
  const from = t.startDate > first ? fr(t.startDate) : null,
    to = t.endDate && t.endDate < last ? fr(t.endDate) : null;
  if (from && to) return ` (du ${from} au ${to})`;
  return from ? ` (à partir du ${from})` : to ? ` (jusqu'au ${to})` : "";
}

export type EmployeeMonth = NonNullable<ReturnType<typeof employeeMonth>>;

/** « CP 7 j dont 6 décomptés » : le dimanche d'une semaine posée en entier ne se retire pas du solde (C02-255). */
function counted(posed: number, days: readonly { date: string; part: string }[], unit: LeaveUnit) {
  const n = cpCounted(days, unit);
  if (n.eq(String(posed))) return "";
  return ` dont ${n.toString().replace(".", ",")} décompté${n.gte(2) ? "s" : ""}`;
}

type Heures = NonNullable<EmployeeMonth["r"]>;

export const absencesText = (r: Pick<Heures, "absences" | "absenceDates">, unit: LeaveUnit) =>
  Object.entries(r.absences)
    .filter(([k]) => k !== "repos_hebdo")
    .map(
      ([k, n]) =>
        `${absenceShort(k)} ${String(n).replace(".", ",")} j${k === "conge_paye" ? counted(n, r.absenceDates[k] ?? [], unit) : ""} (${absenceDays(r.absenceDates[k] ?? [])})`,
    )
    .join(" · ");

function contractText(c: EmployeeMonth["own"][number]) {
  const temps =
    c.timeMeasure === "jours"
      ? " forfait jours"
      : c.weeklyHours
        ? ` ${c.weeklyHours.replace(/\.00$/, "").replace(".", ",")} h`
        : "";
  return `${contractKindLabel(c.kind)}${temps}`;
}

/**
 * « Avenant au 12/11 (avant : CDI 24 h) » : la colonne Contrat ne montre que la fin du mois, la comptable ne savait pas quelle durée
 * payer jusqu'au 11 (tour 248). Durée et type inchangés (poste, taux) : la date seule.
 */
function amendmentText(a: EmployeeMonth["own"][number], own: EmployeeMonth["own"]) {
  const before = own.find((c) => c.id === a.amendsId);
  const changed = before && contractText(before) !== contractText(a);
  return `Avenant au ${fr(a.startDate)}${changed ? ` (avant : ${contractText(before)})` : ""}`;
}

/** RH-05 : en cours de mois, la part encore à venir (planning) est dite à côté du total. */
function hoursText(r: Heures) {
  if (r.upcomingMin <= 0) return hh(r.workedMin);
  if (r.upcomingMin < r.workedMin) return `${hh(r.workedMin)} (dont ${hh(r.upcomingMin)} à venir)`;
  return `${hh(r.workedMin)} (à venir)`;
}

/** RH-02 : jours fériés travaillés (compensation HCR, 1er mai payé double) pour le cabinet. */
export const holidaysText = (r: Pick<Heures, "holidays"> | undefined) =>
  (r?.holidays ?? [])
    .map((x) => {
      const base = `${fr(x.date)} ${x.label} ${hh(x.minutes)}`;
      if (x.eve) return `${base} (après minuit, service du ${fr(x.eve)})`;
      return x.afterMidnight ? `${base} (dont ${hh(x.afterMidnight)} après minuit)` : base;
    })
    .join(" · ");

/** Heures majorées : prévues au contrat (déjà dans le salaire mensuel) et au-delà, chacune dans sa colonne. */
function extraHours(r: Heures | undefined) {
  if (!r) return { comp10: "", comp25: "", contratMaj: "", sup10: "", sup20: "", sup50: "" };
  return {
    comp10: hh(r.split.comp10),
    comp25: hh(r.split.comp25),
    // RHP-01 (v0.596) : colonnes Sup. = au-delà de la durée du contrat ; la part prévue au contrat (déjà dans le salaire
    // mensuel) va dans sa propre colonne, pour que la comptable ne la paie pas deux fois.
    contratMaj: hh(r.contractOt.ot10 + r.contractOt.ot20 + r.contractOt.ot50),
    sup10: hh(r.split.ot10 - r.contractOt.ot10),
    sup20: hh(r.split.ot20 - r.contractOt.ot20),
    sup50: hh(r.split.ot50 - r.contractOt.ot50),
  };
}

function healthText({ atHome, current, myHealth }: EmployeeMonth) {
  if (!atHome || !current || current.kind === "extra" || !isEmployment(current.kind)) return "";
  if (!myHealth) return "Non renseignée";
  if (myHealth.kind === "dispense") return `Dispense${myHealth.dispenseReason ? ` (${myHealth.dispenseReason})` : ""}`;
  return `Adhésion${myHealth.employeeShare ? `, part salarié ${fmtAmount(myHealth.employeeShare)}` : ""}`;
}

/** Colonnes de la ligne. */
export function variableValues(data: MonthData, m: EmployeeMonth, sensitive: boolean): Record<VariableKey, string> {
  const { first, last } = data;
  const { r, own, mv, current, d, myBonuses, myTransport, myPass, underContract } = m;
  // Semaines entières : embauché le 1er janvier, un vendredi, ses heures sont dans la semaine du 28 décembre. Sans mention,
  // la comptable lisait une ligne de décembre sans contrat ni date d'entrée (C02-119).
  const later = r && !current ? own.find((c) => c.startDate > last) : undefined;
  const shown = current ?? later;
  const mouvement = [
    later && `Embauche le ${fr(later.startDate)} : heures de la semaine commencée avant le 1er`,
    moveText("Entrée", mv.entries),
    ...mv.amendments.map((a) => amendmentText(a, own)),
    moveText("Sortie", mv.exits),
  ]
    .filter(Boolean)
    .join(" · ");
  return {
    contrat: shown ? contractText(shown) : "",
    mouvement,
    heures: r ? hoursText(r) : underContract ? "0" : "",
    joursForfait: r?.dayRate
      ? `${daysOf(r.dayRate.halves)}${r.dayRate.upcoming ? ` (dont ${daysOf(r.dayRate.upcoming)} à venir)` : ""}`
      : "",
    ...extraHours(r),
    repos: r?.restMin ? hh(r.restMin) : "",
    // RH-02 : heures de 22 h à 7 h et jours fériés travaillés (compensation HCR, 1er mai payé double) pour le cabinet.
    nuit: r?.nightMin ? hh(r.nightMin) : "",
    feries: holidaysText(r),
    repas: r?.meals ? String(r.meals) : "",
    absences: r ? absencesText(r, data.p.cpUnit) : "",
    injustifiees: r?.noShows ? String(r.noShows) : "",
    acompte: d?.acompte ? fmtCents(d.acompte) : "",
    saisie: d?.saisie ? fmtCents(d.saisie) : "",
    primes: myBonuses.length
      ? `${fmtCents(myBonuses.reduce((t, b) => t + cents(b.amountGross), 0n))} (${myBonuses.map((b) => b.label).join(", ")})`
      : "",
    transport: [
      myPass?.text ?? "",
      ...myTransport.map(
        (t) => `${transportLabel(t.kind)} ${fmtAmount(t.monthlyAmount)}${partOfMonth(t, first, last)}`,
      ),
    ]
      .filter(Boolean)
      .join(" · "),
    mutuelle: sensitive ? healthText(m) : "",
  };
}
