import { offerShown } from "@/lib/billing/switch";
import { todayParis } from "@/lib/web/scope";
import { routeSession } from "@/lib/auth/session";
import { db } from "@/lib/db/pool";
import { withoutTenant } from "@/lib/db/tenant";
import { writeAudit } from "@/lib/services/core/audit";
import { isPlatformAdmin } from "@/lib/services/platform/platform";
import { dataRoom, dataRoomCsv } from "@/lib/services/platform/data-room";
import { billingRevenue, revenueCsv } from "@/lib/services/billing/revenue";
import { requestIp } from "@/lib/web/request-ip";

/**
 * Chiffres clés en CSV (lot A « rachat », v0.661) : super-administrateur ALTAIR seulement (404 sinon). Chiffres agrégés,
 * sans nom de restaurant ni donnée personnelle ; le téléchargement est inscrit au journal d'audit de la plateforme.
 */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s || !(await isPlatformAdmin(s.user.id))) return new Response("Page introuvable", { status: 404 });
  const [d, revenue] = await Promise.all([dataRoom(s.user.id), billingRevenue(s.user.id)]);
  const body = dataRoomCsv(d) + (offerShown() ? revenueCsv(revenue) : "");
  const fileName = `altair-chiffres-cles-${todayParis(d.generatedAt)}.csv`;
  await withoutTenant(() =>
    writeAudit(db, {
      organizationId: null,
      userId: s.user.id,
      action: "platform.data_room_export",
      entityType: "platform",
      after: { fileName },
      ip: requestIp(req),
    }),
  );
  return new Response("\uFEFF" + body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
