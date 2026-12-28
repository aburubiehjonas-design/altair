/**
 * Congés jamais notés (appli HACCP, tour 163). Un restaurant fermé trois semaines sans l'avoir dit retrouvait deux écarts par
 * jour, relevés et nettoyage, à clore un par un ; noter la fermeture après coup n'en fermait aucun.
 *
 * Un jour déjà expliqué à la main (« relevé noté sur papier ») coupe la période : le registre dirait ouvert et fermé à la fois.
 * Une période n'est proposée que si, ces jours-là, personne n'a rien noté, pointé ni vendu, et n'a touché « On est ouvert ».
 * Le responsable confirme ; les écarts restent au registre, clos à son nom avec l'explication.
 */
import { and, asc, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { HaccpError } from "@/lib/haccp/errors";
import { addDaysIso } from "@/lib/haccp/kitchen-labels";
import { inClosure } from "@/lib/haccp/opening";
import { writeAudit } from "@/lib/services/core/audit";
import { requireEstablishment } from "@/lib/services/core/scope";
import { joursTravailles } from "@/lib/services/haccp/haccp-activite";
import { saveClosure } from "@/lib/services/haccp/haccp-now";

const CA = schema.haccpCorrectiveActions,
  HS = schema.haccpDaySettings;

/** Un jour ou deux sans rien ressemblent plus à un oubli qu'à des congés ; plus court, la fermeture se note dans Heures et jours. */
const JOURS_MIN = 3;
/** Une fermeture couvre 92 jours au plus (`addClosure`). */
const JOURS_MAX = 92;
/** Un écart ouvert depuis des années ne fait pas relire tout l'historique. */
const RECUL_JOURS = 400;

export const CLOSED_GAP_TEXT =
  "Restaurant fermé ce jour-là, confirmé par le responsable : aucun relevé, pointage ni vente. Aucune mesure à prendre.";

/** `noted` : la fermeture est déjà notée, il ne reste que ses écarts à clore. */
export type CongesOublies = { from: string; to: string; gaps: number; noted: boolean };
type Periode = CongesOublies & { ids: string[]; days: string[] };

async function trouver(dbx: DB, organizationId: string, establishmentId: string): Promise<Periode[]> {
  const jour = sql<string>`split_part(${CA.dedupKey}, ':', 3)`;
  const oublis = and(
    eq(CA.organizationId, organizationId),
    eq(CA.establishmentId, establishmentId),
    inArray(CA.source, ["releves_manquants", "nettoyage_manquant"]),
    sql`${CA.dedupKey} ~ '^[a-z_]+:[^:]+:[0-9]{4}-[0-9]{2}-[0-9]{2}$'`,
  );
  // La proposition d'un collègue attend sa réponse : elle n'est pas close avec le reste.
  const gaps = await dbx
    .select({ id: CA.id, day: jour })
    .from(CA)
    .where(and(oublis, isNull(CA.closedAt), isNull(CA.proposedAt)));
  if (!gaps.length) return [];
  const [st] = await dbx
    .select({ closures: HS.closures, openOn: HS.openOn, openDays: HS.openDays })
    .from(HS)
    .where(and(eq(HS.organizationId, organizationId), eq(HS.establishmentId, establishmentId)));
  const idsOf = new Map<string, string[]>();
  for (const g of gaps) idsOf.set(g.day, [...(idsOf.get(g.day) ?? []), g.id]);
  const sorted = [...idsOf.keys()].sort();
  const days: string[] = [];
  const oldest = addDaysIso(sorted.at(-1)!, -RECUL_JOURS);
  for (let d = sorted[0]! > oldest ? sorted[0]! : oldest; d <= sorted.at(-1)!; d = addDaysIso(d, 1)) days.push(d);
  const worked = await joursTravailles(dbx, establishmentId, days);
  // C11-172 : un jour dont quelqu'un a déjà donné la raison, close ou proposée, n'est pas déclaré fermé par-dessus.
  const explained = new Set(
    (
      await dbx
        .select({ day: jour })
        .from(CA)
        .where(
          and(
            oublis,
            sql`${jour} >= ${days[0]!}`,
            or(and(isNotNull(CA.closedAt), ne(CA.actionTaken, CLOSED_GAP_TEXT)), isNotNull(CA.proposedAt)),
          ),
        )
    ).map((r) => r.day),
  );
  const saidOpen = new Set([st?.openOn, ...(st?.openDays ?? [])]);

  const out: Periode[] = [];
  let run: string[] = [];
  const close = () => {
    // Bornée par les écarts : un jour de repos avant ou après n'a rien à clore.
    const first = run.findIndex((d) => idsOf.has(d)),
      last = run.findLastIndex((d) => idsOf.has(d));
    const kept = first < 0 ? [] : run.slice(first, last + 1);
    run = [];
    if (!kept.length) return;
    const noted = kept.every((d) => inClosure(st?.closures, d));
    if (!noted && kept.length < JOURS_MIN) return;
    const ids = kept.flatMap((d) => idsOf.get(d) ?? []);
    out.push({ from: kept[0]!, to: kept.at(-1)!, gaps: ids.length, noted, ids, days: kept });
  };
  for (const d of days) {
    if (worked.has(d) || saidOpen.has(d) || explained.has(d)) close();
    else {
      if (run.length === JOURS_MAX) close();
      run.push(d);
    }
  }
  close();
  return out.reverse();
}

/** Périodes sans aucune activité dont les écarts attendent encore, la plus récente d'abord. */
export async function congesOublies(
  ctx: AccessContext,
  establishmentId: string,
  dbx: DB = defaultDb,
): Promise<CongesOublies[]> {
  assertPermission(ctx, "haccp.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  return (await trouver(dbx, ctx.organizationId, establishmentId)).map(({ from, to, gaps, noted }) => ({
    from,
    to,
    gaps,
    noted,
  }));
}

/** Le responsable confirme « on était fermé » : la fermeture est notée, ses écarts sont clos à son nom. Renvoie leur nombre. */
export async function solderCongesOublies(
  ctx: AccessContext,
  establishmentId: string,
  period: { from: string; to: string },
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<number> {
  assertPermission(ctx, "haccp.manage");
  await requireEstablishment(ctx, establishmentId, dbx);
  return dbx.transaction(async (tx) => {
    // Relu au moment de confirmer : la page a pu rester ouverte, et un collègue retrouver ou noter quelque chose.
    const p = (await trouver(tx as unknown as DB, ctx.organizationId, establishmentId)).find(
      (x) => x.from === period.from && x.to === period.to,
    );
    if (!p) throw new HaccpError("Ces jours ont changé entre-temps. Rouvrez la page.");
    const [st] = await tx
      .select({ closures: HS.closures })
      .from(HS)
      .where(and(eq(HS.organizationId, ctx.organizationId), eq(HS.establishmentId, establishmentId)));
    // Seulement les jours qui ne sont pas déjà dans une fermeture notée.
    const missing = p.days.filter((d) => !inClosure(st?.closures, d));
    for (let i = 0; i < missing.length;) {
      let j = i;
      while (missing[j + 1] && missing[j + 1] === addDaysIso(missing[j]!, 1)) j++;
      await saveClosure(
        ctx,
        establishmentId,
        { from: missing[i]!, to: missing[j]!, label: "Notée au retour" },
        tx as unknown as DB,
      );
      i = j + 1;
    }
    const rows = await tx
      .select()
      .from(CA)
      .where(
        and(
          eq(CA.organizationId, ctx.organizationId),
          inArray(CA.id, p.ids),
          isNull(CA.closedAt),
          isNull(CA.proposedAt),
        ),
      )
      .orderBy(asc(CA.detectedAt))
      .for("update");
    for (const before of rows) {
      const [after] = await tx
        .update(CA)
        .set({ actionTaken: CLOSED_GAP_TEXT, closedAt: now, closedBy: ctx.userId, refusalNote: null })
        .where(eq(CA.id, before.id))
        .returning();
      await writeAudit(tx, {
        organizationId: ctx.organizationId,
        userId: ctx.userId,
        action: "haccp_corrective.close_closed_day",
        entityType: "haccp_corrective_action",
        entityId: before.id,
        before,
        after,
      });
    }
    return rows.length;
  });
}
