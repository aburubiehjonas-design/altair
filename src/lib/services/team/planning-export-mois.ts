import { withVisibleKinds } from "@/lib/team/absence-privacy";
import { allFor } from "@/lib/db/concurrency";
import { eq, and, gte, lte, asc, inArray, isNotNull, ne, not } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { absenceWhileEmployed, expectedShift } from "@/lib/services/team/expected-shifts";
import { type AccessContext, assertPermission, hasPermission } from "@/lib/auth/permissions";
import { isActiveOn } from "@/lib/team/hr";
import { addDays, fmtHours, mondayOf } from "@/lib/team/planning";
import { chooseDayMinutes, dayMeals } from "@/lib/team/day-hours";
import { hourBankBalances } from "@/lib/services/team/hour-bank";
import { restRules } from "@/lib/services/team/rest-settings";
import { renderMonthPlanningXlsx } from "@/lib/team/planning-month-xlsx";
import { monthSignatures } from "@/lib/services/team/planning-signatures";
import {
  type MonthGridCell,
  gridStyle,
  type MonthGridRow,
  type MonthGridGroup,
} from "@/lib/team/planning-month-grille";
import { renderMonthPlanningPdf } from "@/lib/team/planning-month-pdf";
import { monthDeductions, fmtCents } from "@/lib/services/team/payroll-deductions";
import { departmentOf, publicHolidayOn } from "@/lib/forecast/calendar";
import { requireEstablishment } from "@/lib/services/core/scope";

/* ───────────── Export du mois pour la comptabilité ───────────── */

type Lectures = Awaited<ReturnType<typeof lireLeMois>>;
type Contrat = Lectures["contracts"][number];
type Ligne = { id: string; position: string; team: string; sort: string; row: MonthGridRow };

/** Shifts, pointages, salariés, contrats et absences du mois. */
async function lireLeMois(org: string, establishmentId: string, first: string, last: string, dbx: DB) {
  const shifts = await dbx
    .select()
    .from(schema.shifts)
    .where(
      and(
        eq(schema.shifts.organizationId, org),
        eq(schema.shifts.establishmentId, establishmentId),
        expectedShift(),
        gte(schema.shifts.date, first),
        lte(schema.shifts.date, last),
      ),
    )
    .orderBy(asc(schema.shifts.date), asc(schema.shifts.startTime));
  const events = await dbx
    .select({
      employeeId: schema.clockEvents.employeeId,
      day: schema.clockEvents.day,
      kind: schema.clockEvents.kind,
      at: schema.clockEvents.at,
      status: schema.clockEvents.status,
      mealTaken: schema.clockEvents.mealTaken,
    })
    .from(schema.clockEvents)
    .where(
      and(
        eq(schema.clockEvents.organizationId, org),
        eq(schema.clockEvents.establishmentId, establishmentId),
        eq(schema.clockEvents.status, "ok"),
        gte(schema.clockEvents.day, first),
        lte(schema.clockEvents.day, last),
      ),
    )
    .orderBy(asc(schema.clockEvents.at));
  const local = await dbx
    .select()
    .from(schema.employees)
    .where(and(eq(schema.employees.organizationId, org), eq(schema.employees.establishmentId, establishmentId)));
  const extraIds = [
    ...new Set(
      [...shifts, ...events]
        .map((s) => s.employeeId)
        .filter((id): id is string => !!id && !local.some((e) => e.id === id)),
    ),
  ];
  const emps = extraIds.length
    ? [
        ...local,
        ...(await dbx
          .select()
          .from(schema.employees)
          .where(and(eq(schema.employees.organizationId, org), inArray(schema.employees.id, extraIds)))),
      ]
    : local;
  const ids = emps.map((e) => e.id);
  const [contracts, allAbsences] = ids.length
    ? await allFor(dbx, [
        () => dbx.select().from(schema.employeeContracts).where(inArray(schema.employeeContracts.employeeId, ids)),
        () =>
          dbx
            .select()
            .from(schema.planningAbsences)
            .where(
              and(
                eq(schema.planningAbsences.organizationId, org),
                inArray(schema.planningAbsences.employeeId, ids),
                // Un congé resté après le départ n'est pas compté, comme dans la paie (C02-281).
                absenceWhileEmployed(),
                gte(schema.planningAbsences.date, first),
                lte(schema.planningAbsences.date, last),
              ),
            ),
      ])
    : [[], []];
  // Jours travaillés dans un autre restaurant : ni un repos, ni des heures d'ici (tour 244).
  const S = schema.shifts;
  const ailleurs = ids.length
    ? await dbx
        .selectDistinct({ employeeId: S.employeeId, date: S.date })
        .from(S)
        .where(
          and(
            eq(S.organizationId, org),
            inArray(S.employeeId, ids),
            ne(S.establishmentId, establishmentId),
            expectedShift(),
            not(and(S.noShow, isNotNull(S.validatedAt))!),
            gte(S.date, first),
            lte(S.date, last),
          ),
        )
    : [];
  const prets = new Set(ailleurs.map((x) => `${x.employeeId}|${x.date}`));
  return { shifts, events, emps, contracts, allAbsences, prets };
}

/** Case d'une journée, avec ses minutes, et le jour travaillé et les repas qu'elle ajoute au total. */
function caseDuJour(
  d: string,
  mine: Lectures["shifts"],
  clocked: Lectures["events"],
  abs: Lectures["allAbsences"],
  inContract: (d: string) => boolean,
  prete: boolean,
) {
  const ds = mine.filter((s) => s.date === d),
    da = abs.filter((a) => a.date === d && a.kind !== "repos_hebdo");
  const present = ds.filter((s) => !(s.validatedAt && s.noShow));
  // Mêmes heures que la préparation de la paie : validées, sinon pointées, sinon prévues (v0.855).
  const ev = clocked.filter((x) => x.day === d);
  const h = chooseDayMinutes(ds, ev, { plannedFallback: "any" });
  const m = h.minutes;
  // Absence de la journée (la journée entière d'abord) : son code, ou la moitié de la case si le salarié a aussi travaillé.
  const morning = da.find((a) => a.part === "matin"),
    afternoon = da.find((a) => a.part === "apres_midi");
  const main = da.find((a) => a.part === "journee") ?? morning ?? afternoon;
  /** Matin et après-midi absents : une journée d'un même motif, ou deux moitiés à compter chacune (C02-278). */
  const both = main?.part === "matin" && !!afternoon;
  const jour = (cell: MonthGridCell, worked = 0, meals = 0) => ({ cell, minutes: m, worked, meals });
  if (present.length || (h.method === "clock" && m > 0)) {
    const eaten = dayMeals(ds, ev, h);
    const counts: Record<string, number> = {};
    for (const a of da) counts[a.kind] = (counts[a.kind] ?? 0) + (a.part === "journee" ? 1 : 0.5);
    const more = da.length > 1 || main?.part === "journee";
    return jour(
      {
        text: fmtHours(m),
        style: "work",
        ...(main ? { half: main.kind } : {}),
        ...(more ? { counts } : {}),
        ...(eaten ? { meals: eaten } : {}),
      },
      1,
      eaten,
    );
  }
  if (both && afternoon!.kind !== main!.kind)
    return jour({
      text: `${gridStyle(main!.kind).code}/${gridStyle(afternoon!.kind).code}`,
      style: main!.kind,
      halfDay: true,
      half: afternoon!.kind,
    });
  if (main)
    return jour({
      text: gridStyle(main.kind).code,
      style: main.kind,
      ...(main.part !== "journee" && !both ? { halfDay: true } : {}),
    });
  if (ds.length) return jour({ text: "NV", style: "noshow" });
  if (prete) return jour({ text: gridStyle("prete").code, style: "prete" });
  if (!inContract(d)) return jour({ text: "-", style: "off" });
  return jour({ text: "R", style: "rest" });
}

/** Ligne d'un salarié, ou rien s'il n'a rien dans le mois et pas de contrat qui le couvre. */
function ligneDuSalarie(
  e: Lectures["emps"][number],
  { shifts, events, contracts, allAbsences: absences, prets }: Lectures,
  days: string[],
): Ligne | null {
  const first = days[0]!,
    last = days[days.length - 1]!;
  const own = contracts.filter((c) => c.employeeId === e.id);
  const mine = shifts.filter((s) => s.employeeId === e.id),
    clocked = events.filter((x) => x.employeeId === e.id),
    abs = absences.filter((a) => a.employeeId === e.id);
  const covering = own
    .filter((c) => c.startDate <= last && (c.endDate === null || c.endDate >= first))
    .sort((a, b) => (a.startDate < b.startDate ? 1 : -1));
  if (!mine.length && !clocked.length && !abs.length && (e.archivedAt || !covering.length)) return null;
  const inContract = (d: string) => !own.length || own.some((c) => isActiveOn(c, d));
  const parJour = days.map((d) => caseDuJour(d, mine, clocked, abs, inContract, prets.has(`${e.id}|${d}`)));
  const somme = (k: "minutes" | "worked" | "meals") => parJour.reduce((n, j) => n + j[k], 0);
  const minutes = somme("minutes");
  const position = covering[0]?.position?.trim() || e.team;
  return {
    id: e.id,
    position,
    team: e.team,
    sort: `${e.lastName.toLowerCase()} ${e.firstName.toLowerCase()}`,
    row: {
      id: e.id,
      team: e.team,
      minutes,
      bank: undefined,
      name: `${e.firstName} ${e.lastName}`,
      contract: dureeDuContrat(covering[0]),
      cells: parJour.map((j) => j.cell),
      hours: fmtHours(minutes),
      workedDays: somme("worked"),
      meals: somme("meals"),
    },
  };
}

const dureeDuContrat = (k: Contrat | undefined) =>
  k?.timeMeasure === "jours" ? "Forfait" : k?.weeklyHours ? `${String(Number(k.weeklyHours)).replace(".", ",")}h` : "";

/** Colonnes du comptable : compteur d'heures, acomptes et saisies. */
async function colonnesDuComptable(
  ctx: AccessContext,
  establishmentId: string,
  month: string,
  last: string,
  rows: Ligne[],
  dbx: DB,
) {
  // Bande d'heures en vigueur ce mois-là : solde du compteur à la fin de la semaine du dernier jour du mois.
  if ((await restRules(ctx.organizationId, dbx)).bankOn(establishmentId, mondayOf(last))) {
    const bank = new Map((await hourBankBalances(ctx, establishmentId, last, {}, dbx)).map((b) => [b.id, b.balance]));
    for (const x of rows) {
      const m = bank.get(x.id) ?? 0;
      x.row.bank = m === 0 ? "0h" : `${m > 0 ? "+" : "-"}${fmtHours(Math.abs(m))}`;
    }
  }
  // Acomptes et saisies sur salaire du mois (v0.267) : montants individuels, seulement pour la direction et la comptable.
  if (hasPermission(ctx, "team.sensitive")) {
    const ded = await monthDeductions(ctx, [establishmentId], month, dbx);
    for (const x of rows) {
      const d = ded.get(x.id);
      x.row.acompte = d?.acompte ? fmtCents(d.acompte) : "";
      x.row.saisie = d?.saisie ? fmtCents(d.saisie) : "";
    }
  }
}

const etatSignature = (g: SignatureDuMois) =>
  g.status === "signe"
    ? `Signé le ${g.signedAt!.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit" })}`
    : g.status === "partiel"
      ? `Partiel ${g.weeksSigned}/${g.weeksTotal} sem.`
      : g.status === "a_resigner"
        ? "À re-signer"
        : g.status === "non_signe"
          ? "Non signé"
          : "-";

type SignatureDuMois = Awaited<ReturnType<typeof monthSignatures>> extends Map<string, infer G> ? G : never;

async function colonneSignature(ctx: AccessContext, month: string, rows: Ligne[], dbx: DB) {
  // v0.323 : signature du mois par salarié (dernière colonne + page de preuve), demande de Jonas du 11/12 (contrôle URSSAF).
  const sigs = await monthSignatures(
    ctx,
    rows.map((x) => x.id),
    month,
    dbx,
  );
  const at = (d: Date) =>
    d
      .toLocaleString("fr-FR", {
        timeZone: "Europe/Paris",
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
      .replace(" ", " à ");
  for (const x of rows) {
    const g = sigs.get(x.id);
    if (!g) continue;
    x.row.signature = {
      status: g.status,
      label: etatSignature(g),
      png: g.png,
      periods: g.periods.map((q) => ({ label: q.label, signedAt: at(q.signedAt) })),
    };
  }
}

function parPoste(rows: Ligne[]) {
  // Groupes par poste (intitulé du contrat, sinon l'équipe), rangés par équipe puis par poste.
  const groups: MonthGridGroup[] = [];
  for (const x of [...rows].sort(
    (a, b) =>
      a.team.localeCompare(b.team, "fr") ||
      a.position.localeCompare(b.position, "fr") ||
      a.sort.localeCompare(b.sort, "fr"),
  )) {
    const g =
      groups.find((y) => y.name === x.position) ??
      (groups.push({ name: x.position, rows: [] }), groups[groups.length - 1]!);
    g.rows.push(x.row);
  }
  return groups;
}

/**
 * Planning d'un mois (AAAA-MM) en PDF pour la ou le comptable : récapitulatif puis une page par salarié, chaque jour avec
 * heures (validées, sinon pointées, sinon planifiées : comme la préparation de la paie), repos et absences. Exportable avant la fin
 * du mois : les jours à venir reprennent le planning prévu. Salariés retenus : ceux qui ont un shift ou une absence dans
 * le mois, et ceux (non archivés) de l'établissement dont un contrat couvre le mois.
 */
export async function monthPlanningData(
  ctx: AccessContext,
  establishmentId: string,
  month: string,
  /** `screen` : vue Mois à l'écran (v0.898), sans les colonnes du comptable (bande d'heures, acomptes, signatures). */
  opts: { now?: Date; screen?: boolean } = {},
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "team.view");
  if (!/^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/.test(month)) throw new Error("Mois invalide");
  await requireEstablishment(ctx, establishmentId, dbx);
  const first = `${month}-01`;
  const [yy, mm] = month.split("-").map(Number) as [number, number];
  const dayCount = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  const last = `${month}-${String(dayCount).padStart(2, "0")}`;
  const days = Array.from({ length: dayCount }, (_, i) => addDays(first, i));
  const [est] = await dbx
    .select({ name: schema.establishments.name, postalCode: schema.establishments.postalCode })
    .from(schema.establishments)
    .where(eq(schema.establishments.id, establishmentId));
  const department = departmentOf(est?.postalCode);
  const lu = await lireLeMois(ctx.organizationId, establishmentId, first, last, dbx);
  const mois = { ...lu, allAbsences: withVisibleKinds(ctx, lu.allAbsences) };
  const fr = (d: string, o: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("fr-FR", { timeZone: "UTC", ...o }).format(new Date(`${d}T12:00:00Z`));
  const now = opts.now ?? new Date();
  const rows = lu.emps.map((e) => ligneDuSalarie(e, mois, days)).filter((x) => x !== null);
  if (!opts.screen) {
    await colonnesDuComptable(ctx, establishmentId, month, last, rows, dbx);
    await colonneSignature(ctx, month, rows, dbx);
  }
  const today = now.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" });
  const isoToday = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(now);
  const input = {
    establishment: est?.name ?? "",
    monthLabel: fr(first, { month: "long", year: "numeric" }),
    status: isoToday < last ? `Situation au ${today} : jours à venir selon le planning prévu` : `Situation au ${today}`,
    generatedAt: `édité le ${now.toLocaleString("fr-FR", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" })}`,
    days: days.map((d) => ({
      day: Number(d.slice(8)),
      weekday: "DLMMJVS"[new Date(`${d}T12:00:00Z`).getUTCDay()]!,
      weekend: [0, 6].includes(new Date(`${d}T12:00:00Z`).getUTCDay()),
      holiday: publicHolidayOn(d, department),
    })),
    groups: parPoste(rows),
    totalHours: fmtHours(rows.reduce((n, x) => n + (x.row.minutes ?? 0), 0)),
  };
  return input;
}

export async function monthPlanningPdf(
  ctx: AccessContext,
  establishmentId: string,
  month: string,
  opts: { now?: Date } = {},
  dbx: DB = defaultDb,
) {
  const input = await monthPlanningData(ctx, establishmentId, month, opts, dbx);
  return {
    bytes: await renderMonthPlanningPdf(input),
    fileName: `planning-${month}.pdf`,
    employees: input.groups.reduce((n, g) => n + g.rows.length, 0),
  };
}

/** Même tableau qu'en PDF, en Excel (.xlsx) : pour la comptable ou le cabinet de paie. */
export async function monthPlanningXlsx(
  ctx: AccessContext,
  establishmentId: string,
  month: string,
  opts: { now?: Date } = {},
  dbx: DB = defaultDb,
) {
  const input = await monthPlanningData(ctx, establishmentId, month, opts, dbx);
  return {
    bytes: renderMonthPlanningXlsx(input),
    fileName: `planning-${month}.xlsx`,
    employees: input.groups.reduce((n, g) => n + g.rows.length, 0),
  };
}
