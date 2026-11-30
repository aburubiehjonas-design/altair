import { currentSession } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { SignatureError, signaturePdfForManager } from "@/lib/services/signatures";

/** PDF d'une demande de signature pour la direction : exemplaire signé (avec certificat) ou document envoyé. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await currentSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  try {
    const { bytes, fileName } = await signaturePdfForManager(s.ctx, (await params).id, { ip: req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null });
    return new Response(Buffer.from(bytes), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${fileName}"`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
  } catch (e) {
    if (e instanceof PermissionDeniedError) return new Response("Accès refusé", { status: 403 });
    if (e instanceof SignatureError) return new Response(e.message, { status: 404 });
    throw e;
  }
}
