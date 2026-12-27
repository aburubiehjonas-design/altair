/**
 * Ce que le HACCP attend et que l'accueil « À faire » taisait (audit 360°, chantier 08, tour 61) : refroidissement dont le délai
 * est passé, contrôle de produit jamais terminé, passage ou contrat des prestataires (nuisibles, laboratoire), résultat
 * d'analyse attendu. Une requête par sorte pour tous les restaurants. Lecture seule ; les gestes restent dans les pages du module.
 */
import { and, asc, eq, gte, inArray, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, canAccessEstablishment, type AccessContext } from "@/lib/auth/permissions";
import { nextContractVisit, REGISTRE_LABO_JOURS, REGISTRE_NUISIBLES_JOURS } from "@/lib/haccp/contrat-passages";
import { COOLING_LIMIT, suivisOublies } from "@/lib/haccp/cooling";
import type { ProviderFollowUp, RunningProduct } from "@/lib/home/todo-suivi";
import { addDays } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";

/** Une remise en température ou une mesure à cœur dure moins de deux heures : au-delà, la mesure de fin a été oubliée. */
const PRODUCT_HOURS = 2;

const P = schema.productTemperatures,
  PT = schema.productTemperaturePoints;

/** Suivi encore ouvert dont la mesure de fin est en retard. Une seule règle pour l'accueil et l'alerte de la cloche. */
export function suiviEnRetard(now: Date) {
  const limit = sql`make_interval(mins => coalesce(${P.maxMinutes}, ${COOLING_LIMIT.maxMinutes}))`;
  // Requête imbriquée dans une autre : seule sur sa table, Drizzle écrirait « id » tout court et la compterait fausse (C01-058).
  const sousCible = sql`exists (select 1 from ${PT} where ${PT.productTemperatureId} = ${P.id} and ${PT.cancelledAt} is null and ${PT.temperature} < coalesce(${P.targetTemp}, ${COOLING_LIMIT.targetTemp}) and ${PT.measuredAt} <= ${P.startAt} + ${limit})`;
  return {
    enRetard: and(
      eq(P.status, "en_cours"),
      isNull(P.cancelledAt),
      or(
        and(eq(P.kind, "refroidissement"), sql`${P.startAt} < ${now.toISOString()}::timestamptz - ${limit}`),
        and(ne(P.kind, "refroidissement"), lt(P.startAt, new Date(now.getTime() - PRODUCT_HOURS * 3_600_000))),
      ),
    ),
    /** Même règle que la page HACCP (HACCP-15) : passé sous la cible à temps, il ne manque que la mesure de fin. */
    sousCibleATemps: sql<boolean>`(${sousCible})`,
  };
}

/** Refroidissements dont le délai est passé et contrôles de produit commencés il y a plus de deux heures, encore ouverts. */
export async function runningPastDue(
  ctx: AccessContext,
  establishmentIds: readonly string[],
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<RunningProduct[]> {
  assertPermission(ctx, "haccp.view");
  const ids = establishmentIds.filter((id) => canAccessEstablishment(ctx, id));
  if (!ids.length) return [];
  const { enRetard, sousCibleATemps } = suiviEnRetard(now);
  const rows = await dbx
    .select({
      id: P.id,
      establishmentId: P.establishmentId,
      kind: P.kind,
      label: P.productLabel,
      startAt: P.startAt,
      inTime: sousCibleATemps,
    })
    .from(P)
    .where(and(eq(P.organizationId, ctx.organizationId), inArray(P.establishmentId, ids), enRetard))
    .orderBy(asc(P.startAt));
  const forgotten = new Set(
    suivisOublies(
      rows.map((row) => ({ row })),
      now,
    ).oublies.map((r) => r.row.id),
  );
  return rows.map(({ id, establishmentId, label, kind, inTime }) => ({
    id,
    establishmentId,
    label,
    state: kind !== "refroidissement" ? "produit" : forgotten.has(id) ? "oublie" : inTime ? "fin" : "hors_delai",
  }));
}

/** Contrat en cours et passages d'un prestataire, avec la même règle d'échéance que sa page. */
export async function providersToFollow(
  ctx: AccessContext,
  establishmentIds: readonly string[],
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<ProviderFollowUp[]> {
  assertPermission(ctx, "haccp.view");
  const ids = establishmentIds.filter((id) => canAccessEstablishment(ctx, id));
  if (!ids.length) return [];
  const today = todayParis(now);
  const PC = schema.pestControlContracts,
    PV = schema.pestControlVisits,
    LC = schema.labContracts,
    LV = schema.labVisits;
  const [pest, pestLast, unsigned, lab, labVisits] = await Promise.all([
    dbx
      .select({
        e: PC.establishmentId,
        name: PC.providerName,
        startsOn: PC.startsOn,
        endsOn: PC.endsOn,
        perYear: PC.visitsPerYear,
      })
      .from(PC)
      .where(and(eq(PC.organizationId, ctx.organizationId), inArray(PC.establishmentId, ids), isNull(PC.archivedAt)))
      .orderBy(asc(PC.createdAt)),
    dbx
      .select({ e: PV.establishmentId, last: sql<string>`max(${PV.visitOn})::text` })
      .from(PV)
      .where(
        and(
          eq(PV.organizationId, ctx.organizationId),
          inArray(PV.establishmentId, ids),
          eq(PV.kind, "contrat"),
          isNull(PV.cancelledAt),
          gte(PV.visitOn, addDays(today, -REGISTRE_NUISIBLES_JOURS)),
        ),
      )
      .groupBy(PV.establishmentId),
    // C01-366 : le technicien devait dire l'activité en signant et son lien a expiré. Personne n'était prévenu, même avec
    // des nuisibles cochés.
    dbx
      .select({ id: PV.id, e: PV.establishmentId, on: PV.visitOn })
      .from(PV)
      .where(
        and(
          eq(PV.organizationId, ctx.organizationId),
          inArray(PV.establishmentId, ids),
          isNull(PV.cancelledAt),
          isNull(PV.signedAt),
          isNull(PV.activity),
          lte(PV.signTokenExpiresAt, now),
          gte(PV.visitOn, addDays(today, -REGISTRE_NUISIBLES_JOURS)),
        ),
      )
      .orderBy(asc(PV.visitOn)),
    dbx
      .select({
        e: LC.establishmentId,
        name: LC.providerName,
        startsOn: LC.startsOn,
        endsOn: LC.endsOn,
        perYear: LC.visitsPerYear,
      })
      .from(LC)
      .where(and(eq(LC.organizationId, ctx.organizationId), inArray(LC.establishmentId, ids), isNull(LC.archivedAt)))
      .orderBy(asc(LC.createdAt)),
    dbx
      .select({ id: LV.id, e: LV.establishmentId, on: LV.visitOn, result: LV.result })
      .from(LV)
      .where(
        and(
          eq(LV.organizationId, ctx.organizationId),
          inArray(LV.establishmentId, ids),
          isNull(LV.cancelledAt),
          gte(LV.visitOn, addDays(today, -REGISTRE_LABO_JOURS)),
        ),
      )
      .orderBy(asc(LV.visitOn)),
  ]);
  return ids.flatMap((id) => {
    // La page lit le contrat le plus récent.
    const p = pest.findLast((c) => c.e === id),
      l = lab.findLast((c) => c.e === id);
    const visits = labVisits.filter((v) => v.e === id);
    const awaited = visits.filter((v) => v.result === "en_attente").map((v) => ({ id: v.id, on: v.on }));
    const last = pestLast.find((v) => v.e === id)?.last ?? null;
    const toSign = unsigned.filter((v) => v.e === id).map((v) => ({ id: v.id, on: v.on }));
    return [
      ...(p || toSign.length
        ? [
            {
              establishmentId: id,
              kind: "nuisibles" as const,
              provider: p?.name ?? null,
              due: p ? nextContractVisit(last, p.startsOn, p.perYear) : null,
              endsOn: p?.endsOn ?? null,
              awaited: toSign,
            },
          ]
        : []),
      ...(l || awaited.length
        ? [
            {
              establishmentId: id,
              kind: "laboratoire" as const,
              provider: l?.name ?? null,
              due: l ? nextContractVisit(visits.at(-1)?.on ?? null, l.startsOn, l.perYear) : null,
              endsOn: l?.endsOn ?? null,
              awaited,
            },
          ]
        : []),
    ];
  });
}
