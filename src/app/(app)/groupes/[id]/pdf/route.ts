import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { GroupBookingError, groupBookingPdf } from "@/lib/services/marketing/group-bookings";

/** Fiche PDF d'origine du Club (tarifs confidentiels : reservations.manage). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "reservations.manage")) return new Response("Accès refusé", { status: 403 });
  try {
    const f = await groupBookingPdf(s.ctx, (await params).id);
    return new Response(new Uint8Array(f.bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Cache-Control": "private, no-store",
        "Content-Disposition": `inline; filename="${f.name.replace(/[^\w.\- ]/g, "_")}"`,
      },
    });
  } catch (e) {
    if (e instanceof GroupBookingError) return new Response(e.message, { status: 404 });
    throw e;
  }
}
