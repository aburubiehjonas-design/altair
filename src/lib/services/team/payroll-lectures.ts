/** Paie du mois : lectures en base (services, pointages, salariés, contrats, absences, autres restaurants). Voir `payroll.ts`. */
import { type LeaveUnit } from "@/lib/team/leave";
import { groupBy } from "@/lib/cache/memo";
import { and, asc, eq, gte, inArray, lte, ne } from "drizzle-orm";
import { schema, type DB } from "@/lib/db/pool";
import { establishmentStaff } from "@/lib/services/team/employee-homes";
import { restRules } from "@/lib/services/team/rest-settings";
import { absenceWhileEmployed, expectedShift, halfAbsent } from "@/lib/services/team/expected-shifts";
import { canAccessEstablishment, type AccessContext } from "@/lib/auth/permissions";
import { payrollSpan } from "@/lib/team/payroll-span";

/** Colonnes utiles au calcul : un mois lit des milliers de pointages, relire les 20 colonnes prenait un tiers du temps (C10-087). */
const S = schema.shifts;
const SHIFT_COLUMNS = {
  id: S.id,
  establishmentId: S.establishmentId,
  employeeId: S.employeeId,
  date: S.date,
  startTime: S.startTime,
  endTime: S.endTime,
  breakMinutes: S.breakMinutes,
  actualStart: S.actualStart,
  actualEnd: S.actualEnd,
  actualBreakMinutes: S.actualBreakMinutes,
  meals: S.meals,
  noShow: S.noShow,
  validatedAt: S.validatedAt,
};
const E = schema.clockEvents;
const EVENT_COLUMNS = {
  establishmentId: E.establishmentId,
  employeeId: E.employeeId,
  kind: E.kind,
  at: E.at,
  day: E.day,
  status: E.status,
  mealTaken: E.mealTaken,
};

const cell = (est: string, employeeId: string | null, day: string) => `${est}|${employeeId}|${day}`;

/** Tout ce qu'il faut pour calculer le mois d'un établissement, lu une seule fois. */
export async function lireMoisDePaie(
  ctx: AccessContext,
  establishmentId: string,
  month: string,
  monthLast: string,
  dbx: DB,
) {
  // Semaines entières rattachées au mois (lundi dans le mois) : du premier lundi au dimanche suivant le dernier.
  const { from, to } = payrollSpan(month);
  const org = eq(schema.shifts.organizationId, ctx.organizationId);
  const [shifts, events, staff, halfRows] = await Promise.all([
    dbx
      .select(SHIFT_COLUMNS)
      .from(schema.shifts)
      .where(
        and(
          org,
          eq(schema.shifts.establishmentId, establishmentId),
          expectedShift(),
          gte(schema.shifts.date, from),
          lte(schema.shifts.date, to),
        ),
      ),
    dbx
      .select(EVENT_COLUMNS)
      .from(schema.clockEvents)
      .where(
        and(
          eq(schema.clockEvents.organizationId, ctx.organizationId),
          eq(schema.clockEvents.establishmentId, establishmentId),
          gte(schema.clockEvents.day, from),
          lte(schema.clockEvents.day, to),
        ),
      )
      .orderBy(asc(schema.clockEvents.at)),
    establishmentStaff(ctx.organizationId, establishmentId, dbx),
    dbx
      .select({ id: schema.shifts.id })
      .from(schema.shifts)
      .where(
        and(
          org,
          eq(schema.shifts.establishmentId, establishmentId),
          gte(schema.shifts.date, from),
          lte(schema.shifts.date, to),
          halfAbsent(),
        ),
      ),
  ]);
  // Après une mutation, chaque absence reste dans l'export du restaurant où le salarié était ce jour-là (CA02-13).
  const absences = staff.employees.length
    ? (
        await dbx
          .select()
          .from(schema.planningAbsences)
          .where(
            and(
              eq(schema.planningAbsences.organizationId, ctx.organizationId),
              inArray(
                schema.planningAbsences.employeeId,
                staff.employees.map((e) => e.id),
              ),
              // RH-04 (v0.542) : absences au mois civil (le cabinet fait les bulletins au mois civil), pas aux semaines.
              gte(schema.planningAbsences.date, `${month}-01`),
              lte(schema.planningAbsences.date, monthLast),
              absenceWhileEmployed(),
            ),
          )
          // Même ordre à chaque lecture : l'ordre des motifs changeait, et le mois envoyé passait pour modifié (C12-169).
          .orderBy(asc(schema.planningAbsences.date), asc(schema.planningAbsences.kind))
      ).filter((a) => {
        const e = staff.employees.find((x) => x.id === a.employeeId)!;
        return staff.homeAt(e, a.date) === establishmentId;
      })
    : [];
  const employees = staff.employees.filter((e) => staff.homeAt(e, monthLast) === establishmentId);
  const halfAbsentShifts = new Set(halfRows.map((r) => r.id));
  const ids = new Set<string>([
    ...shifts.flatMap((s) => (s.employeeId ? [s.employeeId] : [])),
    ...events.map((e) => e.employeeId),
    ...absences.map((a) => a.employeeId),
  ]);
  // Un salarié muté vers un autre établissement en cours de mois garde ses heures ici : on charge aussi les salariés
  // présents dans les shifts / pointages de cet établissement, quel que soit leur rattachement actuel.
  const known = new Set(employees.map((e) => e.id));
  const moved = [...ids].filter((id) => !known.has(id));
  const others = moved.length
    ? await dbx
        .select()
        .from(schema.employees)
        .where(and(eq(schema.employees.organizationId, ctx.organizationId), inArray(schema.employees.id, moved)))
    : [];
  const people = [...employees.filter((e) => ids.has(e.id) || !e.archivedAt), ...others];
  const contracts = people.length
    ? await dbx
        .select()
        .from(schema.employeeContracts)
        .where(
          and(
            eq(schema.employeeContracts.organizationId, ctx.organizationId),
            inArray(
              schema.employeeContracts.employeeId,
              people.map((p) => p.id),
            ),
            lte(schema.employeeContracts.startDate, to),
          ),
        )
        .orderBy(asc(schema.employeeContracts.startDate))
    : [];

  // FIN-012 : la durée du travail s'apprécie par salarié et par employeur. Les heures des mêmes semaines dans les autres
  // établissements de la même société comptent pour savoir où commencent les heures supplémentaires.
  const [own0] = await dbx
    .select({
      companyId: schema.establishments.companyId,
      hourBank: schema.establishments.hourBank,
      cpUnit: schema.leaveSettings.cpUnit,
    })
    .from(schema.establishments)
    .leftJoin(schema.leaveSettings, eq(schema.leaveSettings.establishmentId, schema.establishments.id))
    .where(
      and(eq(schema.establishments.organizationId, ctx.organizationId), eq(schema.establishments.id, establishmentId)),
    );
  const others0 = own0
    ? await dbx
        .select({ id: schema.establishments.id, companyId: schema.establishments.companyId })
        .from(schema.establishments)
        .where(
          and(
            eq(schema.establishments.organizationId, ctx.organizationId),
            ne(schema.establishments.id, establishmentId),
          ),
        )
    : [];
  const siblings = others0.filter((x) => x.companyId === own0!.companyId).map((x) => x.id);
  // Durées maximales et repos : tous employeurs confondus (L8261-1), comme au planning. Un salarié prêté au restaurant d'une
  // autre société du groupe pouvait faire 51 h sans aucune alerte (C02-295). Jamais dans le seuil des heures supplémentaires.
  const otherCompanies = others0
    .filter((x) => x.companyId !== own0!.companyId && canAccessEstablishment(ctx, x.id))
    .map((x) => x.id);
  const elsewhere = [...siblings, ...otherCompanies];
  const hourBank = own0?.hourBank ?? false;
  const cpUnit: LeaveUnit = own0?.cpUnit === "ouvres" ? "ouvres" : "ouvrables";
  // Réglage en vigueur ce mois-là : le changer aujourd'hui ne modifie pas la paie des mois passés (C02-098).
  const overtimeAsRest = (await restRules(ctx.organizationId, dbx)).restOn(establishmentId, month);
  const peopleIds = people.map((p) => p.id);
  const [otherShifts, otherEvents] =
    elsewhere.length && peopleIds.length
      ? await Promise.all([
          dbx
            .select(SHIFT_COLUMNS)
            .from(schema.shifts)
            .where(
              and(
                org,
                inArray(schema.shifts.establishmentId, elsewhere),
                inArray(schema.shifts.employeeId, peopleIds),
                expectedShift(),
                gte(schema.shifts.date, from),
                lte(schema.shifts.date, to),
              ),
            ),
          dbx
            .select(EVENT_COLUMNS)
            .from(schema.clockEvents)
            .where(
              and(
                eq(schema.clockEvents.organizationId, ctx.organizationId),
                inArray(schema.clockEvents.establishmentId, elsewhere),
                inArray(schema.clockEvents.employeeId, peopleIds),
                gte(schema.clockEvents.day, from),
                lte(schema.clockEvents.day, to),
              ),
            )
            .orderBy(asc(schema.clockEvents.at)),
        ])
      : [[], []];

  // Audit vitesse du 23/12/2026 : rangés une fois par établissement, salarié et jour (avant : le mois refiltré à chaque case).
  const shiftsBy = groupBy([...shifts, ...otherShifts], (s) => cell(s.establishmentId, s.employeeId, s.date)),
    eventsBy = groupBy([...events, ...otherEvents], (e) => cell(e.establishmentId, e.employeeId, e.day));

  // Congés payés des semaines entières (pas du mois civil) : comptés dans le seuil des heures supplémentaires (C02-001).
  const weekLeave = peopleIds.length
    ? await dbx
        .select({
          employeeId: schema.planningAbsences.employeeId,
          date: schema.planningAbsences.date,
          part: schema.planningAbsences.part,
        })
        .from(schema.planningAbsences)
        .where(
          and(
            eq(schema.planningAbsences.organizationId, ctx.organizationId),
            inArray(schema.planningAbsences.employeeId, peopleIds),
            eq(schema.planningAbsences.kind, "conge_paye"),
            gte(schema.planningAbsences.date, from),
            lte(schema.planningAbsences.date, to),
            absenceWhileEmployed(),
          ),
        )
    : [];

  // Forfait en jours : une demi-journée d'absence laisse une demi-journée de travail (C02-263). Rien à lire sans un tel contrat.
  const dayRateIds = [...new Set(contracts.filter((c) => c.timeMeasure === "jours").map((c) => c.employeeId))];
  const halfDayRows = dayRateIds.length
    ? await dbx
        .select({ employeeId: schema.planningAbsences.employeeId, date: schema.planningAbsences.date })
        .from(schema.planningAbsences)
        .where(
          and(
            eq(schema.planningAbsences.organizationId, ctx.organizationId),
            inArray(schema.planningAbsences.employeeId, dayRateIds),
            ne(schema.planningAbsences.part, "journee"),
            gte(schema.planningAbsences.date, from),
            lte(schema.planningAbsences.date, to),
            absenceWhileEmployed(),
          ),
        )
    : [];
  const halfDays = new Set(halfDayRows.map((a) => `${a.employeeId}|${a.date}`));

  // Restaurant hors du périmètre de l'utilisateur : ses heures ne sont montrées nulle part.
  const legalSites = [establishmentId, ...siblings.filter((x) => canAccessEstablishment(ctx, x)), ...otherCompanies];
  return {
    from,
    to,
    staff,
    absences,
    halfAbsentShifts,
    people,
    contracts,
    siblings,
    hourBank,
    overtimeAsRest,
    cpUnit,
    weekLeave,
    halfDays,
    legalSites,
    servicesDe: (est: string, employeeId: string, day: string) => shiftsBy.get(cell(est, employeeId, day)) ?? [],
    pointagesDe: (est: string, employeeId: string, day: string) => eventsBy.get(cell(est, employeeId, day)) ?? [],
  };
}
export type LecturesPaie = Awaited<ReturnType<typeof lireMoisDePaie>>;
