import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { MenuCardError, menuCardQrSheet } from "@/lib/services/menu-cards";

/** Planche A4 de quatre chevalets QR code vers la carte en ligne (v0.380). Téléchargement seulement. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "marketing.view")) return new Response("Accès refusé", { status: 403 });
  try {
    const bytes = await menuCardQrSheet(s.ctx, (await params).id);
    return new Response(new Uint8Array(bytes), { headers: {
      "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="qr-code-carte.pdf"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    } });
  } catch (e) {
    if (e instanceof MenuCardError) return new Response(e.message, { status: 404 });
    throw e;
  }
}
