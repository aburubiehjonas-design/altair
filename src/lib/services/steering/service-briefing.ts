import { dansLeDelai } from "@/lib/delai";
import { and, between, eq, gte, inArray, notInArray, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import type { PackCode } from "@/lib/modules/packs";
import { listEstablishments } from "@/lib/services/account/structure";
import { orderMailStates } from "@/lib/services/purchasing/order-mail";
import { STALE_DAYS } from "@/lib/services/purchasing/order-catalog";
import { needsTransmission } from "@/lib/purchasing/order-mail-state";
import { parisHHMM, serviceDay } from "@/lib/team/clock";
import { busiest, splitServices } from "@/lib/home/briefing";
import { busiestPlace, type TilePlace } from "@/lib/home/lieu";
import { fermeturesDuJour, HORIZON_FERMETURE, phrasesFermeture } from "@/lib/home/fermeture";
import { logged } from "@/lib/fallback";
import { enteredClosuresUnchecked } from "@/lib/services/finance/forecast";
import { expectedGroups } from "@/lib/services/reservations/reservations-groupes";
import { todayParis } from "@/lib/web/scope";
import { addDaysIso } from "@/lib/reports/period";

/**
 * Briefing du service (audit UX du 19/12/2026, lot 5, F1) : équipe prévue aujourd'hui (midi, soir, shifts à pourvoir) et
 * livraisons attendues aujourd'hui ou en retard. Lecture seule ; chaque partie exige le droit de son module et son pack.
 * `null` dans une partie = lecture impossible (affichée « Donnée manquante »), `undefined` = pas de droit (non affichée).
 */
export type ServiceBriefing = {
  team?: {
    midi: number;
    soir: number;
    open: number;
    /** Prévus mais absents. */ away: number;
    /** Service d'hier encore en cours après minuit. */ eve?: true;
    /** « En bref », plusieurs restaurants : celui qui a le plus de shifts à pourvoir, et celui qui a le plus d'absents (C11-096). */
    openAt?: string;
    awayAt?: string;
    /** Restaurant que la tuile ouvre. */ at?: TilePlace;
  } | null;
  deliveries?: {
    today: string[];
    late: number;
    /** Prévues aujourd'hui, mais jamais parties chez le fournisseur. */ unsent: number;
  } | null;
  /** Réservations du jour, seulement pour un restaurant qui en reçoit dans ALTAIR (au moins une sur 90 jours). */
  bookings?: {
    count: number;
    covers: number;
    /** Groupes du Club attendus aujourd'hui, en plus des réservations (C04-319). */
    groups?: { count: number; people: number };
    at?: TilePlace;
  } | null;
  /** Restaurants fermés aujourd'hui par une fermeture notée, une phrase par date de réouverture. */
  closed?: { lines: string[]; all: boolean };
};

export async function serviceBriefing(
  ctx: AccessContext,
  packs: readonly PackCode[],
  now: Date = new Date(),
  dbx: DB = defaultDb,
  /** Restaurants choisis dans l'en-tête ; tous ceux de la personne par défaut. */
  only?: readonly string[],
): Promise<ServiceBriefing> {
  const today = todayParis(now);
  const places = (await listEstablishments(ctx, dbx))
    .map((r) => ({ id: r.e.id, name: r.e.name }))
    .filter((e) => !only || only.includes(e.id));
  const ids = places.map((e) => e.id);
  const out: ServiceBriefing = {};
  if (!ids.length) return out;
  const jobs: Promise<void>[] = [];
  if (packs.includes("rh") && hasPermission(ctx, "team.view")) {
    const S = schema.shifts;
    const shiftsOf = (day: string) =>
      dbx
        .select({
          establishmentId: S.establishmentId,
          startTime: S.startTime,
          endTime: S.endTime,
          employeeId: S.employeeId,
          noShow: S.noShow,
        })
        .from(S)
        .where(and(eq(S.organizationId, ctx.organizationId), inArray(S.establishmentId, ids), eq(S.date, day)));
    /** Après minuit, tant qu'un shift d'hier court encore, c'est lui qu'on montre : « Personne » était faux (C11-094). */
    const current = async () => {
      const eve = serviceDay(now);
      if (eve !== today) {
        const rows = await shiftsOf(eve);
        const at = parisHHMM(now);
        if (rows.some((r) => r.employeeId && r.endTime <= r.startTime && r.endTime.slice(0, 5) > at))
          return { rows, day: eve, eve: true as const };
      }
      return { rows: await shiftsOf(today), day: today };
    };
    jobs.push(
      dansLeDelai(
        current().then(async ({ rows, day, eve }) => {
          const people = [...new Set(rows.flatMap((r) => (r.employeeId ? [r.employeeId] : [])))];
          const A = schema.planningAbsences;
          const off = people.length
            ? await dbx
                .select({ employeeId: A.employeeId, part: A.part })
                .from(A)
                .where(
                  and(
                    eq(A.organizationId, ctx.organizationId),
                    inArray(A.employeeId, people),
                    eq(A.date, day),
                    // Mi-temps thérapeutique : la personne travaille. Shift posé un jour de repos : elle vient, c'est voulu.
                    notInArray(A.kind, ["temps_partiel_therapeutique", "repos_hebdo"]),
                  ),
                )
            : [];
          const each = places.map((e) => {
            const mine = rows.filter((r) => r.establishmentId === e.id);
            const { open, away } = splitServices(mine, off);
            return { ...e, open, away, problems: open + away, activity: mine.length };
          });
          const openAt = each.length > 1 ? busiest(each, (x) => x.open) : undefined,
            awayAt = each.length > 1 ? busiest(each, (x) => x.away) : undefined,
            at = busiestPlace(each);
          return {
            ...splitServices(rows, off),
            ...(eve && { eve }),
            ...(openAt && { openAt }),
            ...(awayAt && { awayAt }),
            ...(at && { at }),
          };
        }),
      ).then(
        (team) => void (out.team = team),
        () => void (out.team = null),
      ),
    );
  }
  if (packs.includes("achats") && hasPermission(ctx, "purchases.view")) {
    const O = schema.purchaseOrders;
    jobs.push(
      dansLeDelai(
        dbx
          .select({
            id: O.id,
            status: O.status,
            number: O.number,
            emailedTo: O.emailedTo,
            emailedAt: O.emailedAt,
            emailOutboxIds: O.emailOutboxIds,
            expected: O.expectedDate,
            supplier: schema.suppliers.name,
          })
          .from(O)
          .innerJoin(schema.suppliers, eq(schema.suppliers.id, O.supplierId))
          .where(
            and(
              eq(O.organizationId, ctx.organizationId),
              inArray(O.establishmentId, ids),
              inArray(O.status, ["sent", "confirmed"]),
              // Même fenêtre que la page Réceptions : la tuile et la liste donnent le même nombre de retards.
              between(O.expectedDate, addDaysIso(today, -STALE_DAYS), today),
            ),
          )
          .then(async (rows) => {
            const due = rows.filter((r) => String(r.expected) === today);
            return { rows, due, mail: await orderMailStates(ctx, due, dbx) };
          }),
      ).then(
        ({ rows, due, mail }) => {
          const sent = due.filter((r) => !needsTransmission(mail.get(r.id)));
          const todays = sent.map((r) => r.supplier);
          out.deliveries = {
            today: [...new Set(todays)].sort((a, b) => a.localeCompare(b, "fr")),
            late: rows.length - due.length,
            unsent: due.length - sent.length,
          };
        },
        () => void (out.deliveries = null),
      ),
    );
  }
  if (hasPermission(ctx, "reservations.view")) {
    const R = schema.reservations;
    const live = sql`${R.day} = ${today} and ${R.cancelledAt} is null and ${R.status} not in ('annulee', 'no_show')`;
    jobs.push(
      dansLeDelai(
        Promise.all([
          dbx
            .select({
              establishmentId: R.establishmentId,
              count: sql<number>`(count(*) filter (where ${live}))::int`,
              covers: sql<number>`coalesce(sum(${R.covers}) filter (where ${live}), 0)::int`,
            })
            .from(R)
            .where(
              and(
                eq(R.organizationId, ctx.organizationId),
                inArray(R.establishmentId, ids),
                gte(R.day, addDaysIso(today, -90)),
              ),
            )
            .groupBy(R.establishmentId),
          expectedGroups(ctx, ids, today, today, dbx),
        ]),
      ).then(
        ([rows, groups]) => {
          if (!rows.length && !groups.length) return;
          const at = busiestPlace(
            places.map((e) => ({
              ...e,
              problems: 0,
              activity:
                (rows.find((r) => r.establishmentId === e.id)?.count ?? 0) +
                groups.filter((g) => g.establishmentId === e.id).length,
            })),
          );
          out.bookings = {
            count: rows.reduce((n, r) => n + r.count, 0),
            covers: rows.reduce((n, r) => n + r.covers, 0),
            ...(groups.length && {
              groups: { count: groups.length, people: groups.reduce((n, g) => n + g.people, 0) },
            }),
            ...(at && { at }),
          };
        },
        () => void (out.bookings = null),
      ),
    );
  }
  jobs.push(
    dansLeDelai(
      enteredClosuresUnchecked(ctx, ids, { from: today, to: addDaysIso(today, HORIZON_FERMETURE) }, dbx),
    ).then(
      (days) => {
        const fermes = fermeturesDuJour(places, days, today);
        if (fermes.length)
          out.closed = {
            lines: phrasesFermeture(fermes, today, places.length > 1),
            all: fermes.length === places.length,
          };
      },
      // Simple précision : illisible, la journée s'affiche sans elle.
      logged("accueil-fermetures", undefined),
    ),
  );
  await Promise.all(jobs);
  return out;
}
