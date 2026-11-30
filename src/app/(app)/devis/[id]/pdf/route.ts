import { currentSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { QuoteError, quotePdf } from "@/lib/services/quotes";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await currentSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx.role, "quotes.view")) return new Response("Accès refusé", { status: 403 });
  const { id } = await params;
  try {
    const { bytes, fileName } = await quotePdf(s.ctx, id);
    const dl = new URL(req.url).searchParams.get("dl") === "1";
    return new Response(Buffer.from(bytes), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `${dl ? "attachment" : "inline"}; filename="${fileName}"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
  } catch (e) {
    if (e instanceof QuoteError) return new Response("Devis introuvable", { status: 404 });
    throw e;
  }
}
