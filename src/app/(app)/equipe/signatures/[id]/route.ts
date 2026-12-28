import { routeSession } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { SignatureError } from "@/lib/services/team/signatures-commun";
import { signaturePdfForManager } from "@/lib/services/team/signatures";
import { requestIp } from "@/lib/web/request-ip";

/** PDF d'une demande de signature pour la direction : exemplaire signé (avec certificat) ou document envoyé. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  try {
    const { bytes, fileName } = await signaturePdfForManager(s.ctx, (await params).id, { ip: requestIp(req) });
    return new Response(Buffer.from(bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${fileName}"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    if (e instanceof PermissionDeniedError) return new Response("Accès refusé", { status: 403 });
    if (e instanceof SignatureError) return new Response(e.message, { status: 404 });
    throw e;
  }
}
