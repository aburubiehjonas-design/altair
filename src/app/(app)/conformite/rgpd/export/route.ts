import { ZodError } from "zod";
import { routeSession } from "@/lib/auth/session";
import { hasPermission, PermissionDeniedError } from "@/lib/auth/permissions";
import { PrivacyError, PrivacyExportTooLargeError } from "@/lib/services/compliance/privacy-commun";
import { exportCustomerData } from "@/lib/services/compliance/privacy-export-client";
import { exportEmployeeData } from "@/lib/services/compliance/privacy-export-salarie";
import { zipStream } from "@/lib/files/zip";
import { requestIp } from "@/lib/web/request-ip";

/** Export RGPD individuel (ZIP) : ?salarie=<id> ou ?client=<id>, et demande=<id> facultatif. Tracé (audit + journal des téléchargements). */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "privacy.manage")) return new Response("Accès refusé", { status: 403 });
  const sp = new URL(req.url).searchParams;
  const ip = requestIp(req);
  const opts = { requestId: sp.get("demande") || null, ip };
  try {
    const out = sp.get("salarie")
      ? await exportEmployeeData(s.ctx, sp.get("salarie")!, opts)
      : sp.get("client")
        ? await exportCustomerData(s.ctx, sp.get("client")!, opts)
        : null;
    if (!out) return new Response("Précisez le salarié ou le client.", { status: 400 });
    return new Response(zipStream(out.entries), {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${out.fileName}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    if (e instanceof PermissionDeniedError) return new Response("Accès refusé", { status: 403 });
    if (e instanceof PrivacyExportTooLargeError)
      return new Response(e.message, { status: 413, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    if (e instanceof PrivacyError || e instanceof ZodError) return new Response("Introuvable", { status: 404 });
    throw e;
  }
}
