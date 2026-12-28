/** Relevé d'heures du mois : planning, pointages et absences. */
import { and, eq, gte, lte, ne } from "drizzle-orm";
import { schema } from "@/lib/db/pool";
import { absenceWhileEmployed, expectedShift } from "@/lib/services/team/expected-shifts";
import { type Block } from "@/lib/documents/pdf";
import { timesheetDoc } from "@/lib/team/templates";
import { contractDuration, contractKindLabel, versionInPeriod } from "@/lib/team/hr";
import { monthDays, timesheetDays } from "@/lib/team/timesheet";

import { HrDocumentError } from "@/lib/services/team/hr-documents-commun";
import type { DocRequest } from "@/lib/services/team/hr-documents-contrats";

export async function timesheetDocument({
  ctx,
  dbx,
  loaded,
  person,
  options,
  today: t,
  now,
}: DocRequest): Promise<{ blocks: Block[]; titleSuffix: string }> {
  const { e, employer, chains } = loaded;
  const month = options.month && /^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/.test(options.month) ? options.month : null;
  if (!month || month > t.slice(0, 7)) throw new HrDocumentError("Choisissez un mois passé ou le mois en cours.");
  const from = `${month}-01`,
    to = monthDays(month).at(-1)!;
  const org = ctx.organizationId;
  const [shifts, events, absences] = await Promise.all([
    dbx
      .select()
      .from(schema.shifts)
      .where(
        and(
          eq(schema.shifts.organizationId, org),
          eq(schema.shifts.employeeId, e.id),
          expectedShift(),
          gte(schema.shifts.date, from),
          lte(schema.shifts.date, to),
        ),
      ),
    dbx
      .select({
        kind: schema.clockEvents.kind,
        at: schema.clockEvents.at,
        status: schema.clockEvents.status,
        day: schema.clockEvents.day,
        establishmentId: schema.clockEvents.establishmentId,
      })
      .from(schema.clockEvents)
      .where(
        and(
          eq(schema.clockEvents.organizationId, org),
          eq(schema.clockEvents.employeeId, e.id),
          gte(schema.clockEvents.day, from),
          lte(schema.clockEvents.day, to),
          ne(schema.clockEvents.status, "annule"),
        ),
      ),
    dbx
      .select({
        date: schema.planningAbsences.date,
        kind: schema.planningAbsences.kind,
        part: schema.planningAbsences.part,
      })
      .from(schema.planningAbsences)
      .where(
        and(
          eq(schema.planningAbsences.organizationId, org),
          eq(schema.planningAbsences.employeeId, e.id),
          gte(schema.planningAbsences.date, from),
          lte(schema.planningAbsences.date, to),
          absenceWhileEmployed(),
        ),
      ),
  ]);
  // Contrat du mois demandé, même d'une embauche précédente (C02-073).
  const inMonth = versionInPeriod(chains, from, to);
  // Mois en cours : les services à venir ne sont pas des heures faites, le relevé signé s'arrête à aujourd'hui (C02-072).
  const until = to > t ? t : null;
  const contractLabel =
    inMonth &&
    `${contractKindLabel(inMonth.kind)}${contractDuration(inMonth) ? `, ${contractDuration(inMonth)!.replace("Forfait", "forfait")}` : ""}`;
  const blocks = timesheetDoc(
    employer,
    person,
    month,
    timesheetDays(month, shifts, events, absences).filter((d) => !until || d.date <= until),
    { contractLabel, position: inMonth?.position ?? null, until },
    now,
  );
  return { blocks, titleSuffix: ` · ${month.split("-").reverse().join("/")}` };
}
