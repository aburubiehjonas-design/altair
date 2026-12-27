/** Heures faites par les étudiants étrangers dans leur année de 964 heures (C02-235). Lecture seule ; règle dans `lib/team`. */
import type { DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { workedDays } from "@/lib/services/team/holiday-rights";
import { studentYearStart } from "@/lib/team/student-hours";
import type { WorkPermit } from "@/lib/team/work-permits";

export async function studentHours(
  ctx: AccessContext,
  people: readonly { id: string; contractKind: string; permits: readonly WorkPermit[] }[],
  today: string,
  dbx: DB,
): Promise<Map<string, { since: string; minutes: number }>> {
  assertPermission(ctx, "team.sensitive");
  const since = new Map<string, string>();
  for (const p of people) {
    const start = studentYearStart(p.permits, p.contractKind, today);
    if (start) since.set(p.id, start);
  }
  if (!since.size) return new Map();
  const days = await workedDays(ctx, [...since.keys()], today, { from: [...since.values()].sort()[0]! }, dbx);
  return new Map(
    [...since].map(([id, start]) => [
      id,
      {
        since: start,
        minutes: [...(days.get(id) ?? [])].reduce((n, [date, h]) => (date >= start ? n + h.minutes : n), 0),
      },
    ]),
  );
}
