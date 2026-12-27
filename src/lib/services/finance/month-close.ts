/**
 * RH › Fin de mois (v0.390) : tout ce que la comptable doit recevoir pour un établissement et un mois, au même endroit.
 * Heures et majorations (préparation de la paie existante), repas, absences, mouvements du personnel, acomptes, saisies,
 * primes, transport et mutuelle ; contrôle avant l'envoi ; envoi enregistré en version (photo des variables) et
 * corrections faites après l'envoi montrées par comparaison. ALTAIR ne fait pas la paie et ne bloque rien.
 */
import { exitLeftText } from "@/lib/team/exit-left";
import { balancesOnExit } from "@/lib/services/team/leave";
import { isDeepStrictEqual } from "node:util";
import { DOUBLE_GESTE_SECONDES, unSeulGeste } from "@/lib/services/core/double-geste";
import { LectureGardee, empreinteDe } from "@/lib/cache/empreinte";
import { groupBy } from "@/lib/cache/memo";
import { and, asc, desc, eq, exists, gte, inArray, isNull, lt, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { expectedShift, shiftAfterLeaving } from "@/lib/services/team/expected-shifts";
import {
  assertPayrollRead,
  assertPermission,
  canAccessEstablishment,
  hasPermission,
  type AccessContext,
} from "@/lib/auth/permissions";
import { workRegime } from "@/lib/team/heures-legales";
import { contractKindLabel } from "@/lib/team/hr";
import { absenceShort, addDays, mondayOf } from "@/lib/team/planning";
import { chooseDayMinutes } from "@/lib/team/day-hours";
import { decimalHours } from "@/lib/team/payroll";
import { SICKNESS_KINDS, nextMonth } from "@/lib/team/rh";
import {
  absenceRanges,
  compareWithPrevious,
  diffVariables,
  monthBounds,
  monthChecks,
  type MonthCheck,
  type VariableKey,
  type VariableRow,
} from "@/lib/team/month-close";
import { establishmentStaff } from "@/lib/services/team/employee-homes";
import { payrollMonth } from "@/lib/services/team/payroll";
import {
  fmtAmount,
  fmtCents,
  listAdvances,
  monthDeductions,
  pendingAdvanceCount,
} from "@/lib/services/team/payroll-deductions";
import { transportLabel } from "@/lib/services/team/employee-file";
import { transportForPayroll } from "@/lib/services/team/transport";
import { todayParis } from "@/lib/web/scope";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { DomainError } from "@/lib/errors";

const previousMonthOf = (m: string) => {
  const y = Number(m.slice(0, 4)),
    mo = Number(m.slice(5, 7));
  return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, "0")}`;
};

export class MonthCloseError extends DomainError {}

const MONTH_RE = /^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/;
const fullName = (e: { firstName: string; lastName: string; birthName: string }) =>
  `${e.firstName} ${e.lastName || e.birthName}`.trim();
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

/** Page Fin de mois : variables, contrôles, versions envoyées et corrections depuis le dernier envoi. */
export async function monthCloseView(ctx: AccessContext, establishmentId: string, month: string, dbx: DB = defaultDb) {
  assertPayrollRead(ctx);
  await requireEstablishment(ctx, establishmentId, dbx);
  if (!MONTH_RE.test(month)) throw new MonthCloseError("Mois invalide.");
  const sensitive = hasPermission(ctx, "team.sensitive");
  const { rows, checks, extras } = await buildVariables(ctx, establishmentId, month, sensitive, dbx);
  const C = schema.payrollMonthClosings;
  const versions = await dbx
    .select({
      id: C.id,
      version: C.version,
      sentAt: C.sentAt,
      note: C.note,
      openChecks: C.openChecks,
      snapshot: C.snapshot,
      sentBy: C.sentBy,
      by: schema.users.displayName,
    })
    .from(C)
    .leftJoin(schema.users, eq(schema.users.id, C.sentBy))
    .where(and(eq(C.organizationId, ctx.organizationId), eq(C.establishmentId, establishmentId), eq(C.month, month)))
    .orderBy(desc(C.version));
  const lastSent = versions[0] ?? null;
  const changes = lastSent ? diffVariables(lastSent.snapshot as VariableRow[], rows, sensitive) : [];
  return {
    month,
    sensitive,
    rows,
    checks,
    extras,
    changes,
    versions: versions.map((v) => ({
      id: v.id,
      version: v.version,
      sentAt: v.sentAt,
      note: v.note,
      openChecks: v.openChecks,
      by: v.by ?? "Utilisateur",
    })),
  };
}

/** Journée d'un salarié dans un établissement, avec au moins un service non manqué, et ses minutes retenues. */
interface YearDay {
  employeeId: string;
  date: string;
  minutes: number;
}
/** Une ligne par journée : environ cinq restaurants de quarante personnes par processus. */
const KEPT_YEAR = new LectureGardee<readonly YearDay[]>((v) => v.length, 80_000);

/**
 * Journées de l'année pour `yearCounters`. Une année de services et de pointages était relue à chaque ouverture de Fin de
 * mois (audit vitesse 360°, C10-018) : elle ne l'est plus que si un service, un pointage ou une absence a changé.
 */
async function yearDays(ctx: AccessContext, ids: string[], from: string, to: string, dbx: DB) {
  const load = () => yearDaysUncached(ctx, ids, from, to, dbx);
  if (dbx !== defaultDb) return load();
  const E = schema.employees,
    K = schema.employeeContracts,
    org = ctx.organizationId;
  return KEPT_YEAR.lire(
    `${org}|${[...ids].sort().join(",")}|${from}|${to}`,
    () =>
      empreinteDe(dbx, [
        { suivie: "shifts", org, scopes: ids },
        { suivie: "clock_events", org, scopes: ids },
        // Une absence écarte le service du jour (`expectedShift`).
        { suivie: "planning_absences", org, scopes: ids },
        // Un départ aussi : sortie des effectifs et fin du dernier contrat (C02-179).
        { table: E, where: and(eq(E.organizationId, org), inArray(E.id, ids)) },
        { table: K, where: and(eq(K.organizationId, org), inArray(K.employeeId, ids)) },
      ]),
    load,
  );
}

async function yearDaysUncached(
  ctx: AccessContext,
  ids: string[],
  from: string,
  to: string,
  dbx: DB,
): Promise<YearDay[]> {
  const S = schema.shifts;
  const shifts = await dbx
    .select({
      employeeId: S.employeeId,
      establishmentId: S.establishmentId,
      date: S.date,
      startTime: S.startTime,
      endTime: S.endTime,
      breakMinutes: S.breakMinutes,
      actualStart: S.actualStart,
      actualEnd: S.actualEnd,
      actualBreakMinutes: S.actualBreakMinutes,
      validatedAt: S.validatedAt,
      noShow: S.noShow,
    })
    .from(S)
    .where(
      and(
        eq(S.organizationId, ctx.organizationId),
        inArray(S.employeeId, ids),
        expectedShift(),
        gte(S.date, from),
        lte(S.date, to),
      ),
    );
  // Pointages des seules journées pas entièrement validées : ils passent avant les heures prévues, comme pour la paie.
  const CE = schema.clockEvents;
  const events = await dbx
    .select({
      employeeId: CE.employeeId,
      establishmentId: CE.establishmentId,
      day: CE.day,
      kind: CE.kind,
      at: CE.at,
      status: CE.status,
    })
    .from(CE)
    .where(
      and(
        eq(CE.organizationId, ctx.organizationId),
        inArray(CE.employeeId, ids),
        eq(CE.status, "ok"),
        gte(CE.day, from),
        lte(CE.day, to),
        exists(
          dbx
            .select({ one: sql`1` })
            .from(S)
            .where(
              and(
                eq(S.organizationId, ctx.organizationId),
                eq(S.employeeId, CE.employeeId),
                eq(S.establishmentId, CE.establishmentId),
                eq(S.date, CE.day),
                isNull(S.validatedAt),
              ),
            ),
        ),
      ),
    )
    .orderBy(asc(CE.at));
  const eventsBy = groupBy(events, (e) => `${e.employeeId}|${e.day}|${e.establishmentId}`);
  const dayShifts = groupBy(
    shifts.filter((x) => x.employeeId && !x.noShow),
    (x) => `${x.employeeId}|${x.date}|${x.establishmentId}`,
  );
  return [...dayShifts].map(([key, list]) => {
    const [employeeId, date] = key.split("|") as [string, string, string];
    const { minutes } = chooseDayMinutes(list, eventsBy.get(key) ?? [], { plannedFallback: "any" });
    return { employeeId, date, minutes };
  });
}

/**
 * Audit RH v0.631 : jours travaillés par les extras dans le trimestre civil, et heures au-delà de 35 h par semaine depuis
 * le 1er janvier (salariés à temps plein), tous établissements de l'organisation. Shift validé : heures réelles ; sinon
 * prévues. Semaines du lundi au dimanche, rattachées à l'année de leur lundi.
 */
export async function yearCounters(
  ctx: AccessContext,
  ids: string[],
  staff: { id: string; firstName: string; lastName: string | null; birthName: string | null }[],
  contracts: {
    employeeId: string;
    kind: string;
    weeklyHours: string | null;
    timeMeasure?: string | null;
    startDate: string;
    endDate: string | null;
  }[],
  last: string,
  dbx: DB,
) {
  if (!ids.length) return { extrasDays: [], overtimeYear: [] };
  const year = last.slice(0, 4),
    yearStart = `${year}-01-01`;
  const qStart = `${year}-${String(Math.floor((Number(last.slice(5, 7)) - 1) / 3) * 3 + 1).padStart(2, "0")}-01`;
  // Clôture de décembre : la semaine du 31 est lue jusqu'au dimanche, sinon ses heures de janvier ne comptent nulle part.
  const to = last === `${year}-12-31` ? addDays(mondayOf(last), 6) : last;
  const days = await yearDays(ctx, ids, yearStart, to, dbx);
  const contractsBy = groupBy(contracts, (c) => c.employeeId);
  const nameOf = new Map(staff.map((e) => [e.id, `${e.firstName} ${e.lastName || e.birthName || ""}`.trim()]));
  const active = (id: string, d: string) =>
    (contractsBy.get(id) ?? []).findLast((c) => c.startDate <= d && (!c.endDate || c.endDate >= d)) ?? null;
  const extraDays = new Map<string, Set<string>>();
  const weekly = new Map<string, Map<string, number>>();
  for (const x of days) {
    const c = active(x.employeeId, x.date);
    if (c?.kind === "extra" && x.date >= qStart && x.date <= last) {
      const set = extraDays.get(x.employeeId) ?? new Set<string>();
      set.add(x.date);
      extraDays.set(x.employeeId, set);
    }
    if (!c || c.kind === "extra" || workRegime(c) !== "heures" || !c.weeklyHours || Number(c.weeklyHours) < 35)
      continue;
    const k = mondayOf(x.date);
    if (k < yearStart) continue;
    const w = weekly.get(x.employeeId) ?? new Map<string, number>();
    w.set(k, (w.get(k) ?? 0) + x.minutes);
    weekly.set(x.employeeId, w);
  }
  return {
    extrasDays: [...extraDays].map(([id, set]) => ({ id, name: nameOf.get(id) ?? "Salarié", days: set.size })),
    overtimeYear: [...weekly].map(([id, w]) => ({
      id,
      name: nameOf.get(id) ?? "Salarié",
      hours: Math.round([...w.values()].reduce((t, m) => t + Math.max(0, m - 35 * 60), 0) / 6) / 10,
    })),
  };
}

/** Lignes de variables du mois (une par salarié) et contrôles. Les montants ne sont lus qu'avec `sensitive`. */
async function buildVariables(ctx: AccessContext, establishmentId: string, month: string, sensitive: boolean, dbx: DB) {
  const { first, last } = monthBounds(month);
  const p = await payrollMonth(ctx, establishmentId, month, dbx);
  const E = schema.employees,
    K = schema.employeeContracts;
  // Personnel de ce restaurant à la fin du mois : après une mutation, le transport d'un mois passé reste chez l'ancien (CA02-13).
  const { employees, homeAt } = await establishmentStaff(ctx.organizationId, establishmentId, dbx);
  const staff = employees.filter((e) => homeAt(e, last) === establishmentId);
  // Montants du mois rattachés à cet établissement : acomptes et saisies acceptés, primes datées du mois.
  const B = schema.payrollBonuses;
  const [ded, bonuses] = sensitive
    ? await Promise.all([
        monthDeductions(ctx, [establishmentId], month, dbx),
        dbx
          .select()
          .from(B)
          .where(
            and(
              eq(B.organizationId, ctx.organizationId),
              eq(B.establishmentId, establishmentId),
              gte(B.date, first),
              lte(B.date, last),
            ),
          ),
      ])
    : [new Map<string, { acompte: bigint; saisie: bigint }>(), []];
  // Un salarié muté depuis, sans heure ici ce mois-là, garde sa prime ou son acompte dans cet export (C02-054) : ces
  // montants ne sont lus que par l'établissement où ils sont rattachés, ils disparaissaient de la paie.
  const known = new Set([...staff.map((e) => e.id), ...p.rows.map((r) => r.employee.id)]);
  const movedIds = [...new Set([...ded.keys(), ...bonuses.map((b) => b.employeeId)])].filter((id) => !known.has(id));
  const moved = movedIds.length
    ? await dbx
        .select()
        .from(E)
        .where(and(eq(E.organizationId, ctx.organizationId), inArray(E.id, movedIds)))
    : [];
  const ids = [...known, ...moved.map((e) => e.id)];
  const contracts = ids.length
    ? await dbx
        .select()
        .from(K)
        .where(and(eq(K.organizationId, ctx.organizationId), inArray(K.employeeId, ids)))
        .orderBy(asc(K.startDate))
    : [];
  const byEmp = (id: string) => contracts.filter((c) => c.employeeId === id);

  const T = schema.employeeTransportAllowances,
    H = schema.employeeHealthCoverages;
  const [transports, health] =
    sensitive && ids.length
      ? await Promise.all([
          dbx
            .select()
            .from(T)
            .where(
              and(
                eq(T.organizationId, ctx.organizationId),
                inArray(T.employeeId, ids),
                lte(T.startDate, last),
                or(isNull(T.endDate), gte(T.endDate, first)),
              ),
            ),
          dbx
            .select()
            .from(H)
            .where(
              and(
                eq(H.organizationId, ctx.organizationId),
                inArray(H.employeeId, ids),
                lte(H.startDate, last),
                or(isNull(H.endDate), gte(H.endDate, first)),
              ),
            )
            .orderBy(asc(H.startDate)),
        ])
      : [[], []];

  // Navigo et transports (audit RH 20/12) : montant calculé à partir des seuls titres vérifiés, rattaché à l'établissement
  // du salarié (un seul remboursement s'il travaille ailleurs).
  // Seulement pendant son contrat : un Navigo annuel continuait d'être remboursé après le départ (C02-100). Une fiche sans aucun
  // contrat saisi garde son titre : le contrôle « sans contrat » la signale déjà.
  const paidIds = new Set(p.rows.map((r) => r.employee.id));
  const inMonth = (id: string) => {
    const own = byEmp(id);
    if (!own.length || own.some((c) => c.startDate <= last && (!c.endDate || c.endDate >= first))) return true;
    // Embauché après la fin du mois, présent ici pour la seule fin de sa première semaine : son titre part le mois
    // suivant (C02-119).
    return paidIds.has(id) && !own.some((c) => c.startDate > last);
  };
  const homeIds = staff.map((e) => e.id).filter(inMonth);
  const passText = sensitive
    ? await transportForPayroll(
        ctx.organizationId,
        homeIds.map((id) => ({
          id,
          weeklyHours:
            byEmp(id)
              .filter((c) => c.startDate <= last && (!c.endDate || c.endDate >= first))
              .at(-1)?.weeklyHours ?? null,
        })),
        month,
        todayParis(),
        dbx,
      )
    : new Map<string, { text: string; status: string }>();
  const transportMissing: { id: string; name: string }[] = [],
    transportPending: { id: string; name: string }[] = [],
    transportTwice: { id: string; name: string }[] = [];

  const payroll = new Map(p.rows.map((r) => [r.employee.id, r]));
  const rows: VariableRow[] = [];
  const entriesWithoutDpae: { id: string; name: string }[] = [],
    exits: { id: string; name: string; date: string }[] = [];
  const withoutContract: { id: string; name: string }[] = [],
    withoutHours: { id: string; name: string }[] = [],
    idle: { id: string; name: string }[] = [];
  for (const id of ids) {
    const away = moved.find((e) => e.id === id);
    const emp = staff.find((e) => e.id === id) ?? away;
    const r = payroll.get(id);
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
    const hasMoney = Boolean(d?.acompte || d?.saisie || myBonuses.length || myPass?.text);
    // Un salarié apparaît s'il a des heures ou absences, un mouvement, un montant à verser, ou un contrat en cours dans le
    // mois (audit RH 21/12, RH-04 : un salarié sous contrat sans aucune heure ni absence est payé quand même ; il garde sa
    // ligne et il est signalé, au lieu de disparaître du fichier).
    const underContract = Boolean(current && current.kind !== "dirigeant");
    if (!r && !mv.entry && !mv.exit && !mv.amendments.length && !hasMoney && !underContract) continue;
    if (!r && underContract && emp && !away && !emp.archivedAt) idle.push({ id, name: fullName(emp) });
    const name = r?.employee.name ?? (emp ? fullName(emp) : "Salarié");
    const team = r?.employee.team ?? emp?.team ?? "";
    const absences = r
      ? Object.entries(r.absences)
          .filter(([k]) => k !== "repos_hebdo")
          .map(
            ([k, n]) =>
              `${absenceShort(k)} ${String(n).replace(".", ",")} j (${absenceRanges(r.absenceDates[k] ?? [])})`,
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
    const values: Record<VariableKey, string> = {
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
        ...myTransport.map((t) => `${transportLabel(t.kind)} ${fmtAmount(t.monthlyAmount)}`),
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
    rows.push({ employeeId: id, name, team, values });
    if (myPass && (myPass.status === "manquant" || myPass.status === "expire")) transportMissing.push({ id, name });
    if (myPass?.status === "a_verifier") transportPending.push({ id, name });
    if (myPass?.text && myTransport.some((t) => t.kind === "transports_publics")) transportTwice.push({ id, name });
    if (mv.entry) {
      const root = own.find((c) => c.startDate === mv.entry && !c.amendsId);
      if (root && !root.dpaeStatus && !["stage", "dirigeant"].includes(root.kind))
        entriesWithoutDpae.push({ id, name });
    }
    if (mv.exit) exits.push({ id, name, date: mv.exit });
    if (r && r.workedMin > 0 && !r.contract) withoutContract.push({ id, name });
    else if (
      r &&
      r.workedMin > 0 &&
      r.contract &&
      !r.contract.weeklyHours &&
      !["extra", "stage", "dirigeant"].includes(r.contract.kind)
    )
      withoutHours.push({ id, name });
  }
  rows.sort((a, b) => a.team.localeCompare(b.team, "fr") || a.name.localeCompare(b.name, "fr"));

  const { extrasDays, overtimeYear } = await yearCounters(
    ctx,
    ids,
    // Salariés prêtés compris : ils s'affichaient « Salarié » dans les alertes de l'année.
    [
      ...p.rows.map((r) => ({ id: r.employee.id, firstName: r.employee.name, lastName: null, birthName: null })),
      ...staff,
      ...moved,
    ],
    contracts,
    last,
    dbx,
  );
  // Services passés, écartés de la paie parce que le contrat est terminé : la personne a peut-être continué (C02-181).
  const S = schema.shifts;
  const afterEnd = await dbx
    .select({ id: E.id, firstName: E.firstName, lastName: E.lastName, birthName: E.birthName, date: S.date })
    .from(S)
    .innerJoin(E, eq(E.id, S.employeeId))
    .where(
      and(
        eq(S.organizationId, ctx.organizationId),
        eq(S.establishmentId, establishmentId),
        gte(S.date, first),
        lte(S.date, last),
        lt(S.date, todayParis()),
        shiftAfterLeaving(),
      ),
    )
    .orderBy(asc(S.date));
  // Ce qui reste au départ se paie avec le solde de tout compte. Un accès sans la fiche des salariés ne le lit pas.
  const exitLeft = hasPermission(ctx, "team.view") ? await balancesOnExit(ctx, exits, dbx) : null;
  const checks: MonthCheck[] = monthChecks({
    afterEnd: [...groupBy(afterEnd, (x) => x.id)].map(([id, l]) => ({
      id,
      name: fullName(l[0]!),
      days: [...new Set(l.map((x) => x.date))],
    })),
    extrasDays,
    overtimeYear,
    establishmentId,
    plannedOnly: p.rows.map((r) => ({ name: r.employee.name, days: r.days.plannedPast })),
    idle,
    pendingClock: p.rows.reduce((t, r) => t + r.pendingClock, 0),
    incompleteClock: p.rows.map((r) => ({ name: r.employee.name, days: r.incompleteDays })),
    absentClocked: p.rows.map((r) => ({ name: r.employee.name, days: r.absentClocked })),
    mixedWeeks: p.rows.map((r) => ({ name: r.employee.name, days: r.mixedWeeks })),
    legalOvers: p.rows.map((r) => ({ id: r.employee.id, name: r.employee.name, overs: r.legalOvers })),
    withoutBreak: p.rows.map((r) => ({ name: r.employee.name, days: r.withoutBreak })),
    noShows: p.rows.map((r) => ({ name: r.employee.name, count: r.noShows })),
    withoutContract,
    withoutHours,
    pendingAdvances: sensitive ? await pendingAdvanceCount(ctx, establishmentId, dbx) : 0,
    unpaidAdvances: sensitive
      ? {
          month,
          people: (await listAdvances(ctx, establishmentId, { filter: "acceptes", month }, dbx)).rows.map((r) => ({
            name: `${r.firstName} ${r.lastName}`.trim(),
          })),
        }
      : undefined,
    sickness: p.rows.map((r) => ({
      name: r.employee.name,
      days: Object.entries(r.absences)
        .filter(([k]) => SICKNESS_KINDS.has(k))
        .reduce((t, [, n]) => t + n, 0),
    })),
    entriesWithoutDpae,
    exits: exits.map((x) => {
      const left = exitLeft?.get(x.id);
      return { ...x, left: left && exitLeftText(left) };
    }),
    transportMissing,
    transportPending,
    transportTwice,
  });
  // Lot 3 « paie sans oubli » (audit RH 20/12) : comparaison avec le mois précédent tel qu'envoyé à la comptable.
  const prevMonth = previousMonthOf(month);
  const C = schema.payrollMonthClosings;
  const [prevSent] = await dbx
    .select({ snapshot: C.snapshot })
    .from(C)
    .where(
      and(eq(C.organizationId, ctx.organizationId), eq(C.establishmentId, establishmentId), eq(C.month, prevMonth)),
    )
    .orderBy(desc(C.version))
    .limit(1);
  checks.push(
    ...compareWithPrevious(
      establishmentId,
      prevMonth,
      prevSent ? (prevSent.snapshot as VariableRow[]) : null,
      rows,
      sensitive,
    ),
  );
  return { rows, checks, extras: { from: p.from, to: p.to, weeks: p.weeks, hourBank: p.hourBank } };
}

export const closeMonthSchema = z.object({
  establishmentId: z.string().uuid("Établissement obligatoire"),
  month: z.string().regex(MONTH_RE, "Mois invalide"),
  note: z
    .string()
    .trim()
    .max(500, "Note : 500 caractères au plus")
    .optional()
    .transform((v) => v || null),
});

/**
 * « Marquer comme envoyé à la comptable » : enregistre la photo des variables du mois en nouvelle version. Montants
 * compris, donc réservé aux personnes qui ont accès aux données sensibles. Ne bloque ni le planning ni la pointeuse.
 */
export async function closeMonth(ctx: AccessContext, input: z.input<typeof closeMonthSchema>, dbx: DB = defaultDb) {
  assertPermission(ctx, "clock.manage");
  assertPermission(ctx, "team.sensitive");
  const data = closeMonthSchema.parse(input);
  await requireEstablishment(ctx, data.establishmentId, dbx);
  const { rows, checks } = await buildVariables(ctx, data.establishmentId, data.month, true, dbx);
  if (!rows.length) throw new MonthCloseError("Aucune variable de paie ce mois-ci : rien à envoyer.");
  const C = schema.payrollMonthClosings;
  return dbx.transaction(async (tx) => {
    // Double appui (C02-103) : le second envoi attend le premier, et la même photo dans la minute ne fait pas une version de plus.
    await unSeulGeste(tx, `envoi-comptable:${data.establishmentId}:${data.month}`);
    const [prev] = await tx
      .select()
      .from(C)
      .where(
        and(
          eq(C.organizationId, ctx.organizationId),
          eq(C.establishmentId, data.establishmentId),
          eq(C.month, data.month),
        ),
      )
      .orderBy(desc(C.version))
      .limit(1);
    if (
      prev &&
      prev.sentBy === ctx.userId &&
      prev.note === data.note &&
      Date.now() - prev.sentAt.getTime() < DOUBLE_GESTE_SECONDES * 1000 &&
      isDeepStrictEqual(prev.snapshot, JSON.parse(JSON.stringify(rows)))
    )
      return prev;
    const [row] = await tx
      .insert(C)
      .values({
        organizationId: ctx.organizationId,
        establishmentId: data.establishmentId,
        month: data.month,
        version: (prev?.version ?? 0) + 1,
        snapshot: rows,
        openChecks: checks.filter((c) => c.severity !== "bleu").map((c) => c.title),
        note: data.note,
        sentBy: ctx.userId,
      })
      .returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "payroll.month.close",
      entityType: "payroll_month_closing",
      entityId: row!.id,
      after: {
        establishmentId: row!.establishmentId,
        month: row!.month,
        version: row!.version,
        employees: rows.length,
        openChecks: row!.openChecks,
      },
    });
    return row!;
  });
}

/** Version envoyée (pour le fichier Excel « tel qu'envoyé »). */
export async function closingSnapshot(
  ctx: AccessContext,
  establishmentId: string,
  month: string,
  version: number,
  dbx: DB = defaultDb,
) {
  assertPayrollRead(ctx);
  assertPermission(ctx, "team.sensitive");
  await requireEstablishment(ctx, establishmentId, dbx);
  const C = schema.payrollMonthClosings;
  const [row] = await dbx
    .select()
    .from(C)
    .where(
      and(
        eq(C.organizationId, ctx.organizationId),
        eq(C.establishmentId, establishmentId),
        eq(C.month, month),
        eq(C.version, version),
      ),
    );
  if (!row) throw new MonthCloseError("Version introuvable.", { code: "introuvable" });
  return row;
}

/** Lignes du mois pour le fichier Excel (données du jour). */
export async function monthVariables(ctx: AccessContext, establishmentId: string, month: string, dbx: DB = defaultDb) {
  assertPayrollRead(ctx);
  await requireEstablishment(ctx, establishmentId, dbx);
  if (!MONTH_RE.test(month)) throw new MonthCloseError("Mois invalide.");
  return (await buildVariables(ctx, establishmentId, month, hasPermission(ctx, "team.sensitive"), dbx)).rows;
}

/** Accueil « À faire » (v0.448) : le mois a-t-il déjà été envoyé à la comptable pour cet établissement ? */
export async function monthAlreadySent(
  ctx: AccessContext,
  establishmentId: string,
  month: string,
  dbx: DB = defaultDb,
): Promise<boolean> {
  assertPayrollRead(ctx);
  await requireEstablishment(ctx, establishmentId, dbx);
  if (!MONTH_RE.test(month)) throw new MonthCloseError("Mois invalide.");
  const C = schema.payrollMonthClosings;
  const [row] = await dbx
    .select({ id: C.id })
    .from(C)
    .where(and(eq(C.organizationId, ctx.organizationId), eq(C.establishmentId, establishmentId), eq(C.month, month)))
    .limit(1);
  return !!row;
}

/**
 * Mois précédent pas encore parti chez la comptable, une lecture pour tous les restaurants. Jusqu'au 10, pour tous ; après
 * (C08-222), seulement pour ceux qui ont envoyé un des trois mois d'avant : le rappel s'éteignait le 11 alors que l'envoi
 * était en retard, et un restaurant qui n'envoie rien par ALTAIR n'a pas à être relancé tout le mois.
 */
export async function monthsToSend(
  ctx: AccessContext,
  establishmentIds: readonly string[],
  today: string,
  dbx: DB = defaultDb,
): Promise<{ establishmentId: string; month: string; late: boolean }[]> {
  assertPayrollRead(ctx);
  const ids = establishmentIds.filter((id) => canAccessEstablishment(ctx, id));
  if (!ids.length) return [];
  const back = (n: number) => nextMonth(today.slice(0, 7), -n);
  const month = back(1),
    late = Number(today.slice(8, 10)) > 10,
    C = schema.payrollMonthClosings;
  const sent = await dbx
    .selectDistinct({ e: C.establishmentId, month: C.month })
    .from(C)
    .where(
      and(
        eq(C.organizationId, ctx.organizationId),
        inArray(C.establishmentId, ids),
        inArray(C.month, [month, back(2), back(3), back(4)]),
      ),
    );
  return ids
    .filter((id) => {
      const mine = sent.filter((x) => x.e === id);
      return !mine.some((x) => x.month === month) && (!late || mine.length > 0);
    })
    .map((establishmentId) => ({ establishmentId, month, late }));
}

/**
 * Suivi après l'envoi à la comptable (audit RH du 20/12, lot 3) : rien à saisir, tout vient de ce qu'ALTAIR sait déjà.
 * - envoyé : dernière version marquée « envoyée » ;
 * - ouvert par la comptable : premier téléchargement du fichier du mois par un membre au rôle Comptable, après l'envoi ;
 * - bulletins : bulletins de paie du mois rangés dans le dossier des salariés de la version envoyée ;
 * - verrouillé : mois verrouillé (RH › Fin de mois, ou clôture Finance).
 */
export async function monthFollowUp(ctx: AccessContext, establishmentId: string, month: string, dbx: DB = defaultDb) {
  assertPayrollRead(ctx);
  await requireEstablishment(ctx, establishmentId, dbx);
  if (!MONTH_RE.test(month)) throw new MonthCloseError("Mois invalide.");
  const C = schema.payrollMonthClosings;
  const [last] = await dbx
    .select({ version: C.version, sentAt: C.sentAt, snapshot: C.snapshot, by: schema.users.displayName })
    .from(C)
    .leftJoin(schema.users, eq(schema.users.id, C.sentBy))
    .where(and(eq(C.organizationId, ctx.organizationId), eq(C.establishmentId, establishmentId), eq(C.month, month)))
    .orderBy(desc(C.version))
    .limit(1);
  const P = schema.periodCloses;
  const [lock] = await dbx
    .select({ closedAt: P.closedAt })
    .from(P)
    .where(and(eq(P.organizationId, ctx.organizationId), eq(P.establishmentId, establishmentId), eq(P.month, month)));
  if (!last) return { sent: null, opened: null, payslips: null, locked: lock ? { at: lock.closedAt } : null };
  const F = schema.fileDownloads,
    M = schema.memberships;
  const [opened] = await dbx
    .select({ at: F.createdAt, name: schema.users.displayName })
    .from(F)
    .innerJoin(M, and(eq(M.userId, F.userId), eq(M.organizationId, F.organizationId)))
    .leftJoin(schema.users, eq(schema.users.id, F.userId))
    .where(
      and(
        eq(F.organizationId, ctx.organizationId),
        eq(M.role, "accountant"),
        gte(F.createdAt, last.sentAt),
        // Le fichier d'un autre restaurant porte le même nom : l'ouvrir ne dit rien de celui-ci (C19-115). Les anciens
        // téléchargements, sans établissement, ne comptent que si l'organisation n'en a qu'un.
        or(
          eq(F.entityId, establishmentId),
          and(
            isNull(F.entityId),
            sql`(select count(*) from ${schema.establishments} x where x.organization_id = ${ctx.organizationId}) = 1`,
          ),
        ),
        or(
          eq(F.fileName, `altair-variables-paie-${month}.xlsx`),
          eq(F.fileName, `altair-variables-paie-${month}-v${last.version}.xlsx`),
        ),
      ),
    )
    .orderBy(asc(F.createdAt))
    .limit(1);
  const people = (last.snapshot as VariableRow[]).map((r) => ({ id: r.employeeId, name: r.name }));
  const E = schema.employeeFiles;
  const filed = people.length
    ? await dbx
        .selectDistinct({ id: E.employeeId })
        .from(E)
        .where(
          and(
            eq(E.organizationId, ctx.organizationId),
            eq(E.category, "bulletin"),
            eq(E.period, month),
            inArray(
              E.employeeId,
              people.map((p) => p.id),
            ),
          ),
        )
    : [];
  const have = new Set(filed.map((f) => f.id));
  return {
    sent: { at: last.sentAt, version: last.version, by: last.by ?? "Utilisateur" },
    opened: opened ? { at: opened.at, by: opened.name ?? "Comptable" } : null,
    payslips: {
      expected: people.length,
      filed: people.filter((p) => have.has(p.id)).length,
      missing: people.filter((p) => !have.has(p.id)).map((p) => p.name),
    },
    locked: lock ? { at: lock.closedAt } : null,
  };
}
