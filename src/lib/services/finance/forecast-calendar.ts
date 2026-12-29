/**
 * Prévisions corrigées par le calendrier (FIN-FORECAST-005) et événements de l'établissement.
 * Lecture : « finance.view » ; événements : « budget.manage » (écritures auditées). Filtrage par organisation et contrôle de
 * chaque établissement. Jours fériés et vacances scolaires sont calculés sans appel réseau (src/lib/forecast/calendar.ts).
 */
import { typedNumber } from "@/lib/format/nombre-saisi";
import { allFor } from "@/lib/db/concurrency";
import { and, asc, eq, gte, inArray, isNull, lte, or } from "drizzle-orm";
import { z } from "zod";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { addDays, type Period } from "@/lib/finance";
import { monthOf } from "@/lib/reports/period";
import { adjustForecast, type AdjustedForecast } from "@/lib/forecast/adjust";
import { schoolZoneOf, type CalendarEvent, type SchoolZone } from "@/lib/forecast/calendar";
import { ensureSchoolCalendar } from "@/lib/services/steering/public-data";
import {
  dailyActuals,
  firstSalesUnchecked,
  stoppedSalesUnchecked,
  revenueForecast,
} from "@/lib/services/finance/forecast";
import { requireEstablishment } from "@/lib/services/core/scope";
import { writeAudit } from "@/lib/services/core/audit";
import { dejaSaisi } from "@/lib/services/core/double-geste";
import { isCalendarDay } from "@/lib/format/date-heure";
import { DomainError } from "@/lib/errors";

export class ForecastEventError extends DomainError {}
const E = schema.forecastEvents;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
/** Historique lu pour mesurer les effets : un peu plus d'un an. */
export const EFFECT_HISTORY_DAYS = 400;

export const eventSchema = z
  .object({
    label: z.string().trim().min(2, "Nom de l'événement obligatoire").max(120),
    establishmentId: z
      .string()
      .uuid()
      .optional()
      .nullable()
      .or(z.literal(""))
      .transform((v) => v || null),
    fromDay: z
      .string()
      .regex(DAY, "Date de début incomplète : choisissez le jour, le mois et l'année.")
      .refine(isCalendarDay, "Date de début incomplète : choisissez le jour, le mois et l'année."),
    toDay: z
      .string()
      .regex(DAY, "Date de fin incomplète : choisissez le jour, le mois et l'année.")
      .refine(isCalendarDay, "Date de fin incomplète : choisissez le jour, le mois et l'année.")
      .optional()
      .nullable()
      .or(z.literal(""))
      .transform((v) => v || null),
    impactPct: z
      .string()
      .trim()
      .optional()
      .nullable()
      .transform((v, c) => {
        const s = typedNumber(v ?? "", "%").replace(/^\+/, "");
        if (!s) return null;
        if (!/^-?\d{1,3}(\.\d{1,2})?$/.test(s) || Number(s) < -100 || Number(s) > 500) {
          c.addIssue({ code: "custom", message: "Effet attendu entre -100 et +500 %" });
          return z.NEVER;
        }
        return s;
      }),
    note: z
      .string()
      .trim()
      .max(500)
      .optional()
      .nullable()
      .transform((v) => v || null),
  })
  .transform((v, c) => {
    const toDay = v.toDay ?? v.fromDay;
    if (toDay < v.fromDay) {
      c.addIssue({ code: "custom", message: "La fin est avant le début", path: ["toDay"] });
      return z.NEVER;
    }
    if (Date.parse(toDay) - Date.parse(v.fromDay) > 92 * 86_400_000) {
      c.addIssue({ code: "custom", message: "Un événement dure au plus 93 jours", path: ["toDay"] });
      return z.NEVER;
    }
    return { ...v, toDay };
  });
export type EventInput = z.input<typeof eventSchema>;

async function load(ctx: AccessContext, id: string, dbx: DB) {
  if (!isUuid(id)) throw new ForecastEventError("Événement introuvable.", { code: "introuvable" });
  const [r] = await dbx
    .select()
    .from(E)
    .where(and(eq(E.id, id), eq(E.organizationId, ctx.organizationId)));
  if (!r) throw new ForecastEventError("Événement introuvable.", { code: "introuvable" });
  if (r.establishmentId) await requireEstablishment(ctx, r.establishmentId, dbx);
  else if (ctx.establishmentIds !== null)
    throw new ForecastEventError(
      "Cet événement concerne tous les établissements : seule une personne qui les voit tous peut le modifier.",
    );
  return r;
}

export async function createForecastEvent(ctx: AccessContext, input: EventInput, dbx: DB = defaultDb) {
  assertPermission(ctx, "budget.manage");
  const v = eventSchema.parse(input);
  if (v.establishmentId) await requireEstablishment(ctx, v.establishmentId, dbx);
  else if (ctx.establishmentIds !== null) throw new ForecastEventError("Choisissez l'établissement concerné.");
  return dbx.transaction(async (tx) => {
    const saisie = { organizationId: ctx.organizationId, ...v, createdBy: ctx.userId };
    const deja = await dejaSaisi(tx, E, `prevision:${ctx.organizationId}`, saisie);
    if (deja) return deja;
    const [r] = await tx.insert(E).values(saisie).returning();
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "forecast_event.create",
      entityType: "forecast_event",
      entityId: r!.id,
      after: r,
    });
    return r!;
  });
}

export async function deleteForecastEvent(ctx: AccessContext, id: string, dbx: DB = defaultDb) {
  assertPermission(ctx, "budget.manage");
  const before = await load(ctx, id, dbx);
  await dbx.transaction(async (tx) => {
    await tx.delete(E).where(eq(E.id, id));
    await writeAudit(tx, {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      action: "forecast_event.delete",
      entityType: "forecast_event",
      entityId: id,
      before,
    });
  });
}

/** Événements qui touchent une période, pour des établissements (ceux « tous établissements » compris). */
export async function listForecastEvents(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
) {
  assertPermission(ctx, "finance.view");
  for (const id of establishmentIds) await requireEstablishment(ctx, id, dbx);
  const rows = await dbx
    .select({ e: E, est: schema.establishments.name })
    .from(E)
    .leftJoin(schema.establishments, eq(schema.establishments.id, E.establishmentId))
    .where(
      and(
        eq(E.organizationId, ctx.organizationId),
        lte(E.fromDay, period.to),
        gte(E.toDay, period.from),
        establishmentIds.length
          ? or(isNull(E.establishmentId), inArray(E.establishmentId, establishmentIds))
          : isNull(E.establishmentId),
      ),
    )
    .orderBy(asc(E.fromDay));
  return rows.map((r) => ({ ...r.e, establishmentName: r.est }));
}

/** Zone scolaire de chaque établissement (d'après son code postal). */
export async function establishmentZones(
  ctx: AccessContext,
  establishmentIds: string[],
  dbx: DB = defaultDb,
): Promise<Record<string, SchoolZone | null>> {
  // v0.764 : vacances publiées par l'API officielle au-delà de la table intégrée (lues avant chaque calcul de prévision).
  await ensureSchoolCalendar(dbx);
  const out: Record<string, SchoolZone | null> = {};
  for (const id of establishmentIds) out[id] = schoolZoneOf((await requireEstablishment(ctx, id, dbx)).postalCode);
  return out;
}

/** Prévision du CA HT corrigée des jours fériés, vacances scolaires et événements. */
export async function calendarForecast(
  ctx: AccessContext,
  establishmentIds: string[],
  period: Period,
  dbx: DB = defaultDb,
  today?: string,
): Promise<
  AdjustedForecast & {
    events: Awaited<ReturnType<typeof listForecastEvents>>;
    leftOut: string[];
    leftOutNote: string | null;
  }
> {
  assertPermission(ctx, "finance.view");
  // Un restaurant ajouté qui n'a encore jamais vendu effaçait la prévision de tous les autres (C19-478) : il est mis à part,
  // et nommé. Un restaurant qui vend déjà, sans année passée, garde le total incomplet : l'ôter le ferait croire trop bas.
  const sites = [];
  for (const id of establishmentIds) sites.push(await requireEstablishment(ctx, id, dbx));
  const sold = sites.length > 1 ? await firstSalesUnchecked(ctx.organizationId, establishmentIds, dbx) : null;
  // Les effets se mesurent sur les 400 jours avant aujourd'hui, et non avant la période demandée : un même jour prévu changeait
  // de montant selon la question, et la fin de janvier différait entre l'accueil et IA.LTAIR (C19-495). Une période d'un mois
  // déjà fini garde l'historique d'avant elle.
  const learntTo = today && period.to >= monthOf(today).from ? today : period.from;
  // Vendu ou fermé depuis, un restaurant gardait pendant un an la prévision de l'an dernier, puis effaçait celle du groupe
  // (C19-512) : mis à part et nommé, tant qu'un autre vend encore.
  const stopped = await stoppedSalesUnchecked(ctx.organizationId, establishmentIds, learntTo, period, dbx);
  const selling = sites.some((e) => !stopped.has(e.id) && (!sold || sold.has(e.id)));
  const never = sold?.size ? sites.filter((e) => !sold.has(e.id)) : [];
  const ended = sites.filter((e) => stopped.has(e.id));
  const without = selling ? [...never, ...ended] : never;
  const counted = establishmentIds.filter((id) => !without.some((e) => e.id === id));
  const depuis = ended
    .map((e) => `${e.name} depuis le ${stopped.get(e.id)!.split("-").reverse().join("/")}`)
    .join(", ");
  const leftOutNote =
    [
      never.length &&
        `Sans ${never.map((e) => e.name).join(", ")} : aucune vente connue à ce jour, donc rien à prévoir.`,
      ended.length &&
        (selling
          ? `Aucune vente reçue : ${depuis}. ${ended.length > 1 ? "Ils ne sont pas comptés" : "Il n'est pas compté"} dans la prévision.`
          : `Aucune vente reçue : ${depuis}. La prévision suit l'année dernière, comme si rien n'avait changé.`),
    ]
      .filter(Boolean)
      .join(" ") || null;
  const [forecast, zones, events, history] = await allFor(dbx, [
    () => revenueForecast(ctx, counted, period, dbx),
    () => establishmentZones(ctx, counted, dbx),
    () => listForecastEvents(ctx, establishmentIds, period, dbx),
    () => dailyActuals(ctx, counted, { from: addDays(learntTo, -EFFECT_HISTORY_DAYS), to: addDays(learntTo, -1) }, dbx),
  ]);
  const cal: CalendarEvent[] = events.map((e) => ({
    id: e.id,
    establishmentId: e.establishmentId,
    label: e.label,
    from: e.fromDay,
    to: e.toDay,
    impactPct: e.impactPct,
  }));
  const out = adjustForecast({ forecast, history, zones, events: cal });
  if (leftOutNote) out.total = { ...out.total, warnings: [leftOutNote, ...out.total.warnings] };
  return { ...out, events, leftOut: without.map((e) => e.id), leftOutNote };
}
