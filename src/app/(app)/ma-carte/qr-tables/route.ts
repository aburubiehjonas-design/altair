import { routeSession } from "@/lib/auth/session";
import { hasPermission, PermissionDeniedError } from "@/lib/auth/permissions";
import { MenuCardError, menuLinkQrSheet } from "@/lib/services/menu-cards";

/** Planche A4 de chevalets QR code vers la carte du jour de l'établissement (lien permanent, v0.396). `?e=` établissement. */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "marketing.manage")) return new Response("Accès refusé", { status: 403 });
  const e = new URL(req.url).searchParams.get("e") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(e)) return new Response("Établissement inconnu", { status: 404 });
  try {
    const bytes = await menuLinkQrSheet(s.ctx, e);
    return new Response(new Uint8Array(bytes), { headers: {
      "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="qr-code-carte-du-jour.pdf"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    } });
  } catch (err) {
    if (err instanceof MenuCardError || err instanceof PermissionDeniedError) return new Response(err.message, { status: 404 });
    throw err;
  }
}
