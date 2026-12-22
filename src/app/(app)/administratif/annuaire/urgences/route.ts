import { routeSession } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { emergencyPdf } from "@/lib/administratif/emergency-pdf";
import { emergencySheet } from "@/lib/services/administratif/administratif-annuaire";
import { DomainError } from "@/lib/errors";
import { todayParis } from "@/lib/web/scope";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (body: string, status: number) =>
  new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

/** Fiche urgences en PDF A4 (v0.801) : ?e=<établissement>. */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return text("Non authentifié", 401);
  const e = new URL(req.url).searchParams.get("e") ?? "";
  if (!UUID.test(e)) return text("Établissement invalide.", 400);
  try {
    const sheet = await emergencySheet(s.ctx, e);
    return new Response(new Uint8Array(await emergencyPdf(sheet, todayParis())), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": 'inline; filename="numeros-urgence.pdf"',
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    if (error instanceof PermissionDeniedError) return text("Accès refusé", 403);
    if (error instanceof DomainError) return text(error.message, 404);
    throw error;
  }
}
