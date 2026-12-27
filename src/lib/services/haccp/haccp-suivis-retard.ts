/**
 * Refroidissement dont le délai est passé, remise en température restée ouverte : une alerte dans la cloche (C01-296). L'écran le
 * disait, mais seulement à qui l'ouvrait. Une seule alerte par suivi, réglée dès que la mesure de fin est prise ou le suivi annulé.
 */
import { and, asc, eq, gte, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { COOLING_FORGOTTEN_MS } from "@/lib/haccp/cooling";
import { PRODUCT_TEMP_KINDS } from "@/lib/haccp/rules";
import { serviceDay } from "@/lib/haccp/service-time";
import { aMoment } from "@/lib/format/date-heure";
import { aLieu } from "@/lib/format/lieu";
import { chacun } from "@/lib/ops/chacun";
import { suiviEnRetard } from "@/lib/services/haccp/haccp-attente";
import { organisationOuverte } from "@/lib/services/core/access";
import { dispatchNotification, settleNotifications } from "@/lib/services/core/notification-center";
import { ifSomeoneTold, membersWith, mustReach } from "@/lib/services/core/notification-commun";

/** Délai passé sans mesure sous la cible : presse. Il ne manque que la mesure de fin : peut attendre. */
export const RUNNING_LATE_KINDS = ["refroidissement_hors_delai", "suivi_a_terminer"] as const;

const P = schema.productTemperatures;
type Tx = Parameters<typeof settleNotifications>[0];

export const runningHref = (r: { id: string; establishmentId: string; kind: string }) =>
  `/haccp/${r.kind === "refroidissement" ? "refroidissement" : "temperatures-produit"}?e=${r.establishmentId}#suivi-${r.id}`;

/** Mesure de fin prise ou suivi annulé : l'alerte passe à « lue » tout de suite, et le téléphone ne sonne plus au matin. */
export const settleRunningLate = (
  tx: Tx,
  r: { id: string; organizationId: string; establishmentId: string; kind: string },
) => settleNotifications(tx, r.organizationId, { kinds: RUNNING_LATE_KINDS, href: runningHref(r) });

/** Produit passé sous la température visée dans le délai, d'après les mesures non annulées. */
export async function underTargetInTime(tx: Tx, id: string): Promise<boolean> {
  const [r] = await tx
    .select({ yes: suiviEnRetard(new Date()).sousCibleATemps })
    .from(P)
    .where(eq(P.id, id));
  return !!r?.yes;
}

/**
 * La mesure qui prouvait le bon refroidissement est annulée (C16-283) : « il manque la mesure de fin » devient « délai dépassé, à
 * mesurer maintenant ». L'ancienne alerte se règle et sa marque tombe, sinon la vraie alerte ne partait jamais.
 */
export async function reopenRunningLate(
  tx: Tx,
  r: { id: string; organizationId: string; establishmentId: string; kind: string },
) {
  await settleRunningLate(tx, r);
  const A = schema.haccpLateAlerts;
  await tx.delete(A).where(and(eq(A.establishmentId, r.establishmentId), eq(A.taskKey, `suivi:${r.id}`)));
}

/** Passe du planificateur (toutes les 15 minutes), pour tous les restaurants. Au-delà d'un jour, le suivi est oublié : la page le dit. */
export async function runRunningLateAlerts(now: Date = new Date(), dbx: DB = defaultDb): Promise<{ sent: number }> {
  const { enRetard, sousCibleATemps } = suiviEnRetard(now);
  const E = schema.establishments,
    A = schema.haccpLateAlerts;
  const key = sql<string>`'suivi:' || ${P.id}::text`;
  const rows = await dbx
    .select({
      id: P.id,
      organizationId: P.organizationId,
      establishmentId: P.establishmentId,
      kind: P.kind,
      label: P.productLabel,
      startAt: P.startAt,
      place: E.name,
      inTime: sousCibleATemps,
    })
    .from(P)
    .innerJoin(E, eq(E.id, P.establishmentId))
    .where(
      and(
        enRetard,
        gte(P.startAt, new Date(now.getTime() - COOLING_FORGOTTEN_MS)),
        organisationOuverte(P.organizationId),
        sql`not exists (select 1 from ${A} where ${A.establishmentId} = ${P.establishmentId} and ${A.taskKey} = ${key})`,
      ),
    )
    .orderBy(asc(P.startAt));
  const suite = chacun("suivis de température en retard");
  let sent = 0;
  for (const r of rows)
    await suite.essayer(`suivi ${r.id}`, async () => {
      // Marque et alerte ensemble (C12-027), et rien si personne ne la reçoit (C16-207) : elle repart à la passe suivante.
      const told = await ifSomeoneTold(dbx, async (tx) => {
        const [cur] = await tx
          .select({ status: P.status, cancelledAt: P.cancelledAt })
          .from(P)
          .where(eq(P.id, r.id))
          .for("update");
        if (cur?.status !== "en_cours" || cur.cancelledAt) return false;
        const cooling = r.kind === "refroidissement",
          late = cooling && !r.inTime;
        const what = cooling
          ? "Refroidissement"
          : (PRODUCT_TEMP_KINDS.find((k) => k.code === r.kind)?.label ?? "Température produit");
        const title = `${what} ${late ? "hors délai" : "à terminer"} ${aLieu(r.place)} : ${r.label}`.slice(0, 200);
        const [mark] = await tx
          .insert(A)
          .values({
            organizationId: r.organizationId,
            establishmentId: r.establishmentId,
            day: serviceDay(r.startAt),
            taskKey: `suivi:${r.id}`,
            title,
          })
          .onConflictDoNothing()
          .returning({ id: A.id });
        if (!mark) return false;
        const since = `Commencé ${aMoment(r.startAt, now)}`;
        const reached = await dispatchNotification(
          tx,
          r.organizationId,
          await membersWith(tx, r.organizationId, "haccp.manage", r.establishmentId),
          {
            category: "hygiene",
            kind: late ? "refroidissement_hors_delai" : "suivi_a_terminer",
            title,
            body: late
              ? `${since}, aucune mesure sous la température visée dans le délai. Mesurer le produit maintenant, puis décider : le jeter ou le consommer tout de suite.`
              : `${since}. Il manque la mesure de fin.`,
            href: runningHref(r),
          },
        );
        mustReach(reached);
        return true;
      });
      if (told) sent++;
    });
  suite.conclure();
  return { sent };
}
