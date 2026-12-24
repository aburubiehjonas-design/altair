import { and, eq, gte, inArray, notInArray, sql } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import type { PackCode } from "@/lib/modules/packs";
import { listEstablishments } from "@/lib/services/account/structure";
import { splitServices } from "@/lib/home/briefing";
import { todayParis } from "@/lib/web/scope";
import { addDaysIso } from "@/lib/reports/period";

/**
 * Briefing du service (audit UX du 19/12/2026, lot 5, F1) : équipe prévue aujourd'hui (midi, soir, shifts à pourvoir) et
 * livraisons attendues aujourd'hui ou en retard. Lecture seule ; chaque partie exige le droit de son module et son pack.
 * `null` dans une partie = lecture impossible (affichée « Donnée manquante »), `undefined` = pas de droit (non affichée).
 */
export type ServiceBriefing = {
  team?: { midi: number; soir: number; open: number; /** Prévus mais absents. */ away: number } | null;
  deliveries?: { today: string[]; late: number } | null;
  /** Réservations du jour, seulement pour un restaurant qui en reçoit dans ALTAIR (au moins une sur 90 jours). */
  bookings?: { count: number; covers: number } | null;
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
  const ids = (await listEstablishments(ctx)).map((r) => r.e.id).filter((id) => !only || only.includes(id));
  const out: ServiceBriefing = {};
  if (!ids.length) return out;
  const jobs: Promise<void>[] = [];
  if (packs.includes("rh") && hasPermission(ctx, "team.view")) {
    const S = schema.shifts;
    jobs.push(
      dbx
        .select({ startTime: S.startTime, employeeId: S.employeeId, noShow: S.noShow })
        .from(S)
        .where(and(eq(S.organizationId, ctx.organizationId), inArray(S.establishmentId, ids), eq(S.date, today)))
        .then(async (rows) => {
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
                    eq(A.date, today),
                    // Mi-temps thérapeutique : la personne travaille. Shift posé un jour de repos : elle vient, c'est voulu.
                    notInArray(A.kind, ["temps_partiel_therapeutique", "repos_hebdo"]),
                  ),
                )
            : [];
          return splitServices(rows, off);
        })
        .then(
          (team) => void (out.team = team),
          () => void (out.team = null),
        ),
    );
  }
  if (packs.includes("achats") && hasPermission(ctx, "purchases.view")) {
    const O = schema.purchaseOrders;
    jobs.push(
      dbx
        .select({ expected: O.expectedDate, supplier: schema.suppliers.name })
        .from(O)
        .innerJoin(schema.suppliers, eq(schema.suppliers.id, O.supplierId))
        .where(
          and(
            eq(O.organizationId, ctx.organizationId),
            inArray(O.establishmentId, ids),
            inArray(O.status, ["sent", "confirmed"]),
          ),
        )
        .then(
          (rows) => {
            const todays = rows.filter((r) => String(r.expected) === today).map((r) => r.supplier);
            // En retard : attendue depuis 14 jours au plus (au-delà, Achats la signale déjà comme ancienne).
            const lateFrom = new Date(Date.parse(today) - 14 * 86_400_000).toISOString().slice(0, 10);
            const late = rows.filter((r) => String(r.expected) < today && String(r.expected) >= lateFrom).length;
            out.deliveries = { today: [...new Set(todays)].sort((a, b) => a.localeCompare(b, "fr")), late };
          },
          () => void (out.deliveries = null),
        ),
    );
  }
  if (hasPermission(ctx, "reservations.view")) {
    const R = schema.reservations;
    const live = sql`${R.day} = ${today} and ${R.cancelledAt} is null and ${R.status} not in ('annulee', 'no_show')`;
    jobs.push(
      dbx
        .select({
          any: sql<number>`count(*)::int`,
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
        .then(
          ([r]) => {
            if (r?.any) out.bookings = { count: r.count, covers: r.covers };
          },
          () => void (out.bookings = null),
        ),
    );
  }
  await Promise.all(jobs);
  return out;
}
