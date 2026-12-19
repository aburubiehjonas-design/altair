import { and, eq, inArray } from "drizzle-orm";
import { db as defaultDb, schema, type DB } from "@/lib/db/pool";
import { hasPermission, type AccessContext } from "@/lib/auth/permissions";
import type { PackCode } from "@/lib/modules/packs";
import { listEstablishments } from "@/lib/services/account/structure";
import { splitServices } from "@/lib/home/briefing";
import { todayParis } from "@/lib/web/scope";

/**
 * Briefing du service (audit UX du 19/12/2026, lot 5, F1) : équipe prévue aujourd'hui (midi, soir, shifts à pourvoir) et
 * livraisons attendues aujourd'hui ou en retard. Lecture seule ; chaque partie exige le droit de son module et son pack.
 * `null` dans une partie = lecture impossible (affichée « Donnée manquante »), `undefined` = pas de droit (non affichée).
 */
export type ServiceBriefing = {
  team?: { midi: number; soir: number; open: number } | null;
  deliveries?: { today: string[]; late: number } | null;
};

export async function serviceBriefing(
  ctx: AccessContext,
  packs: readonly PackCode[],
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<ServiceBriefing> {
  const today = todayParis(now);
  const ids = (await listEstablishments(ctx)).map((r) => r.e.id);
  const out: ServiceBriefing = {};
  if (!ids.length) return out;
  const jobs: Promise<void>[] = [];
  if (packs.includes("rh") && hasPermission(ctx, "team.view")) {
    const S = schema.shifts;
    jobs.push(
      dbx
        .select({ startTime: S.startTime, employeeId: S.employeeId })
        .from(S)
        .where(and(eq(S.organizationId, ctx.organizationId), inArray(S.establishmentId, ids), eq(S.date, today)))
        .then(
          (rows) => void (out.team = splitServices(rows)),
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
  await Promise.all(jobs);
  return out;
}
