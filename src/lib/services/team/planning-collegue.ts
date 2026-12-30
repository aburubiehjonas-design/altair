import { and, desc, eq, gt, inArray, isNotNull, like, ne, or } from "drizzle-orm";
import { type DB, db as defaultDb, schema } from "@/lib/db/pool";
import { type AccessContext, assertPermission } from "@/lib/auth/permissions";
import { requireEstablishment } from "@/lib/services/core/scope";
import { changeTold } from "@/lib/services/team/planning-notices";
import { pluriel } from "@/lib/format/pluriel";
import { addDays } from "@/lib/team/planning";
import { PlanningError } from "@/lib/services/team/planning-commun";

type Trace = { establishmentId?: unknown; date?: unknown; to?: unknown };
const lignes = (v: unknown): Trace[] =>
  v && typeof v === "object" ? ((Array.isArray(v) ? v : ((v as { shifts?: Trace[] }).shifts ?? [v])) as Trace[]) : [];

/**
 * Publier depuis un écran ouvert avant les gestes d'un collègue annonçait à l'équipe des horaires que personne n'avait relus
 * (appli Planning, tour 242). La publication s'arrête une fois et dit qui a changé quoi ; l'écran, relu, laisse passer la suivante.
 * `vuA` : heure à laquelle le serveur a préparé l'écran. Seuls les shifts de cette semaine et de ce restaurant comptent.
 */
export async function refuserSiCollegue(
  dbx: DB,
  ctx: AccessContext,
  week: { establishmentId: string; monday: string },
  vuA: string | null | undefined,
) {
  const depuis = new Date(vuA ?? "");
  if (Number.isNaN(depuis.getTime())) return;
  const L = schema.auditLog;
  const rows = await dbx
    .select({
      action: L.action,
      establishmentId: L.establishmentId,
      before: L.before,
      after: L.after,
      name: schema.users.displayName,
    })
    .from(L)
    .innerJoin(schema.users, eq(schema.users.id, L.userId))
    .where(
      and(
        eq(L.organizationId, ctx.organizationId),
        gt(L.createdAt, depuis),
        isNotNull(L.userId),
        ne(L.userId, ctx.userId),
        or(like(L.action, "shift.%"), inArray(L.action, ["planning.duplicate", "planning.free_absent"])),
      ),
    )
    .orderBy(desc(L.createdAt))
    .limit(300);
  const sunday = addDays(week.monday, 6);
  const ici = rows.filter((r) =>
    [...lignes(r.before), ...lignes(r.after)].some((x) => {
      const jour = String(x.date ?? x.to ?? "");
      return (x.establishmentId ?? r.establishmentId) === week.establishmentId && jour >= week.monday && jour <= sunday;
    }),
  );
  if (!ici.length) return;
  const noms = [...new Set(ici.map((r) => r.name))];
  throw new PlanningError(
    `${noms.slice(0, 2).join(" et ")} ${noms.length > 1 ? "ont" : "a"} fait ${pluriel(ici.length, "changement")} dans cette semaine depuis que vous l'avez ouverte. Regardez le planning, puis publiez à nouveau.`,
    { code: "conflit" },
  );
}

/** Semaine modifiée après publication : les personnes concernées l'ont-elles déjà appris (`changeTold`, tour 243) ? */
export async function weekAnnounced(ctx: AccessContext, establishmentId: string, monday: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "team.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  return changeTold(ctx.organizationId, establishmentId, monday, dbx);
}
