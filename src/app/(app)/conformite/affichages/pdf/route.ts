import { routeSession } from "@/lib/auth/session";
import { hasPermission, PermissionDeniedError } from "@/lib/auth/permissions";
import { ComplianceError } from "@/lib/services/compliance/compliance";
import { postingsPdf } from "@/lib/services/compliance/compliance-postings";
import { todayParis } from "@/lib/web/scope";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (body: string, status: number) =>
  new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

/** Affiches en PDF : ?e=<établissement>&format=A4|A3, et code=<affiche> ou public=salaries|clients (toutes sinon). */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return text("Non authentifié", 401);
  if (!hasPermission(s.ctx, "compliance.view")) return text("Accès refusé", 403);
  const sp = new URL(req.url).searchParams;
  const e = sp.get("e") ?? "",
    paper = sp.get("format") === "A3" ? "A3" : "A4",
    code = sp.get("code"),
    aud = sp.get("public");
  if (!UUID.test(e)) return text("Établissement invalide.", 400);
  try {
    const today = todayParis();
    const out = await postingsPdf(s.ctx, e, {
      code,
      paper,
      today,
      audience: aud === "salaries" || aud === "clients" ? aud : null,
    });
    const name = code ? `affiche-${code}-${paper}.pdf` : `affichages-${aud ?? "tous"}-${paper}-${today}.pdf`;
    return new Response(new Uint8Array(out.bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${name}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    if (error instanceof PermissionDeniedError) return text("Accès refusé", 403);
    if (error instanceof ComplianceError) return text(error.message, 404);
    throw error;
  }
}
