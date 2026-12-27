/** Fin de mois : la ligne d'un salarié, en textes, telle que la comptable la reçoit (fonctions pures). */

import { schema } from "@/lib/db/pool";
import { contractKindLabel } from "@/lib/team/hr";
import { absenceShort, addDays } from "@/lib/team/planning";
import { decimalHours } from "@/lib/team/payroll";
import { absenceRanges, type VariableKey } from "@/lib/team/month-close";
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

type Contract = typeof schema.employeeContracts.$inferSelect;

/** Mouvements d'un salarié dans le mois : entrée (nouveau contrat, pas un renouvellement), avenant, sortie (fin sans suite). */
function movements(own: readonly Contract[], first: string, last: string) {
  const out: { entry?: string; exit?: string; amendments: string[] } = { amendments: [] };
  for (const c of own) {
    if (c.startDate >= first && c.startDate <= last) {
      if (c.amendsId) out.amendments.push(c.startDate);
      else if (
        !own.some(
          (o) => o.id !== c.id && o.startDate < c.startDate && (!o.endDate || o.endDate >= addDays(c.startDate, -1)),
        )
      )
        out.entry = c.startDate;
    }
    if (
      c.endDate &&
      c.endDate >= first &&
      c.endDate <= last &&
      !own.some((o) => o.id !== c.id && o.startDate > c.startDate && o.startDate <= addDays(c.endDate!, 1))
    )
      out.exit = c.endDate;
  }
  return out;
}

/** Ce qui compte ce mois-ci pour un salarié : contrat, mouvements, montants dus et rattachement. */
export function employeeMonth(data: MonthData, id: string) {
  const { first, last, p, staff, ded, bonuses, moved, byEmp, transports, health, homeIds, passText } = data;
  const away = moved.find((e) => e.id === id);
  const emp = staff.find((e) => e.id === id) ?? away;
  const r = p.rows.find((x) => x.employee.id === id);
  const own = byEmp(id);
  const mv = movements(own, first, last);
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
  if (!r && !mv.entry && !mv.exit && !mv.amendments.length && !hasMoney && !underContract) return null;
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

/** Colonnes de la ligne. */
export function variableValues(data: MonthData, m: EmployeeMonth, sensitive: boolean): Record<VariableKey, string> {
  const { first, last } = data;
  const { r, own, mv, current, d, myBonuses, atHome, myTransport, myHealth, myPass, underContract } = m;
  const absences = r
    ? Object.entries(r.absences)
        .filter(([k]) => k !== "repos_hebdo")
        .map(
          ([k, n]) => `${absenceShort(k)} ${String(n).replace(".", ",")} j (${absenceRanges(r.absenceDates[k] ?? [])})`,
        )
        .join(" · ")
    : "";
  // Semaines entières : embauché le 1er janvier, un vendredi, ses heures sont dans la semaine du 28 décembre. Sans mention,
  // la comptable lisait une ligne de décembre sans contrat ni date d'entrée (C02-119).
  const later = r && !current ? own.find((c) => c.startDate > last) : undefined;
  const shown = current ?? later;
  const mouvement = [
    later && `Embauche le ${fr(later.startDate)} : heures de la semaine commencée avant le 1er`,
    mv.entry && `Entrée le ${fr(mv.entry)}`,
    ...mv.amendments.map((a) => `Avenant au ${fr(a)}`),
    mv.exit && `Sortie le ${fr(mv.exit)}`,
  ]
    .filter(Boolean)
    .join(" · ");
  return {
    contrat: shown
      ? `${contractKindLabel(shown.kind)}${shown.timeMeasure === "jours" ? " forfait jours" : shown.weeklyHours ? ` ${shown.weeklyHours.replace(/\.00$/, "").replace(".", ",")} h` : ""}`
      : "",
    mouvement,
    // RH-05 : en cours de mois, la part encore à venir (planning) est dite à côté du total.
    heures: r
      ? r.upcomingMin > 0 && r.upcomingMin < r.workedMin
        ? `${hh(r.workedMin)} (dont ${hh(r.upcomingMin)} à venir)`
        : r.upcomingMin > 0
          ? `${hh(r.workedMin)} (à venir)`
          : hh(r.workedMin)
      : underContract
        ? "0"
        : "",
    comp10: r ? hh(r.split.comp10) : "",
    comp25: r ? hh(r.split.comp25) : "",
    // RHP-01 (v0.596) : colonnes Sup. = au-delà de la durée du contrat ; la part prévue au contrat (déjà dans le salaire
    // mensuel) va dans sa propre colonne, pour que la comptable ne la paie pas deux fois.
    contratMaj: r ? hh(r.contractOt.ot10 + r.contractOt.ot20 + r.contractOt.ot50) : "",
    sup10: r ? hh(r.split.ot10 - r.contractOt.ot10) : "",
    sup20: r ? hh(r.split.ot20 - r.contractOt.ot20) : "",
    sup50: r ? hh(r.split.ot50 - r.contractOt.ot50) : "",
    repos: r?.restMin ? hh(r.restMin) : "",
    // RH-02 : heures de 22 h à 7 h et jours fériés travaillés (compensation HCR, 1er mai payé double) pour le cabinet.
    nuit: r?.nightMin ? hh(r.nightMin) : "",
    feries: (r?.holidays ?? [])
      .map((x) => {
        const base = `${fr(x.date)} ${x.label} ${hh(x.minutes)}`;
        if (x.eve) return `${base} (après minuit, service du ${fr(x.eve)})`;
        return x.afterMidnight ? `${base} (dont ${hh(x.afterMidnight)} après minuit)` : base;
      })
      .join(" · "),
    repas: r?.meals ? String(r.meals) : "",
    absences,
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
    mutuelle:
      !sensitive || !atHome || !current || current.kind === "extra"
        ? ""
        : !myHealth
          ? "Non renseignée"
          : myHealth.kind === "dispense"
            ? `Dispense${myHealth.dispenseReason ? ` (${myHealth.dispenseReason})` : ""}`
            : `Adhésion${myHealth.employeeShare ? `, part salarié ${fmtAmount(myHealth.employeeShare)}` : ""}`,
  };
}
