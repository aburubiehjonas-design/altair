import { routeSession } from "@/lib/auth/session";
import { logGeneratedDownload } from "@/lib/services/core/file-downloads";
import { requestIp } from "@/lib/web/request-ip";
import { PermissionDeniedError, hasPermission } from "@/lib/auth/permissions";
import { QuoteError, quotePdf } from "@/lib/services/finance/quotes";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "quotes.view")) return new Response("Accès refusé", { status: 403 });
  const { id } = await params;
  try {
    const { bytes, fileName } = await quotePdf(s.ctx, id);
    const dl = new URL(req.url).searchParams.get("dl") === "1";
    await logGeneratedDownload(s.ctx, {
      permission: "quotes.view",
      source: "generated_report",
      fileName,
      disposition: dl ? "attachment" : "inline",
      bytes,
      ip: requestIp(req),
    });
    return new Response(Buffer.from(bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${dl ? "attachment" : "inline"}; filename="${fileName}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    if (e instanceof QuoteError) return new Response("Devis introuvable", { status: 404 });
    if (e instanceof PermissionDeniedError) return new Response("Accès refusé à cet établissement", { status: 403 });
    throw e;
  }
}
