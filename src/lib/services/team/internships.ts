/** Stages de la même société, pour les contrôles de la fiche d'un stagiaire (C02-256). Lecture seule. */
import { and, eq } from "drizzle-orm";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { headcountByCompany } from "@/lib/services/finance/admin-calendar";
import { requireEstablishment } from "@/lib/services/core/scope";
import { contractChains } from "@/lib/team/hr";
import { hostWarnings } from "@/lib/team/internships";

/**
 * Trop de stagiaires, trop par tuteur ou stage trop proche du précédent. La règle porte sur la société entière : les
 * phrases ne donnent que des nombres, jamais le nom d'un stagiaire d'un autre établissement.
 */
export async function internshipHostWarnings(
  ctx: AccessContext,
  mine: {
    employeeId: string;
    establishmentId: string;
    startDate: string;
    endDate: string | null;
    position: string;
    tutor: string | null;
  },
  today: string,
  dbx: DB = defaultDb,
): Promise<string[]> {
  assertPermission(ctx, "team.manage");
  const here = await requireEstablishment(ctx, mine.establishmentId, dbx);
  const c = schema.employeeContracts,
    e = schema.employees,
    s = schema.establishments;
  const rows = await dbx
    .select({ c, establishmentId: e.establishmentId })
    .from(c)
    .innerJoin(e, eq(e.id, c.employeeId))
    .innerJoin(s, eq(s.id, e.establishmentId))
    .where(and(eq(c.organizationId, ctx.organizationId), eq(c.kind, "stage"), eq(s.companyId, here.companyId)));
  // Un membre limité à ses établissements ne compte que ceux-là : l'effectif de toute la société est lu sans cette limite.
  const heads = await headcountByCompany({ ...ctx, establishmentIds: null }, today, dbx);
  // Une prolongation (avenant) reste le même stage.
  const others = contractChains(rows.map((r) => r.c)).map((ch) => {
    const last = ch.versions.at(-1)!;
    return {
      employeeId: last.employeeId,
      startDate: ch.root.startDate,
      endDate: last.endDate,
      position: last.position,
      tutor: last.internTutor,
      sameEstablishment: rows.find((r) => r.c.employeeId === last.employeeId)!.establishmentId === mine.establishmentId,
    };
  });
  return hostWarnings(mine, others, heads.get(here.companyId)?.employed ?? 0);
}
