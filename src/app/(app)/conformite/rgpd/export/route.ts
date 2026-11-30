import { ZodError } from "zod";
import { currentSession } from "@/lib/auth/session";
import { hasPermission, PermissionDeniedError } from "@/lib/auth/permissions";
import { PrivacyError, PrivacyExportTooLargeError, exportCustomerData, exportEmployeeData } from "@/lib/services/privacy";
import { zipStream } from "@/lib/files/zip";

/** Export RGPD individuel (ZIP) : ?salarie=<id> ou ?client=<id>, et demande=<id> facultatif. Tracé (audit + journal des téléchargements). */
export async function GET(req: Request) {
  const s = await currentSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx.role, "privacy.manage")) return new Response("Accès refusé", { status: 403 });
  const sp = new URL(req.url).searchParams;
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
  const opts = { requestId: sp.get("demande") || null, ip };
  try {
    const out = sp.get("salarie") ? await exportEmployeeData(s.ctx, sp.get("salarie")!, opts)
      : sp.get("client") ? await exportCustomerData(s.ctx, sp.get("client")!, opts) : null;
    if (!out) return new Response("Précisez le salarié ou le client.", { status: 400 });
    return new Response(zipStream(out.entries), { headers: { "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="${out.fileName}"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
  } catch (e) {
    if (e instanceof PermissionDeniedError) return new Response("Accès refusé", { status: 403 });
    if (e instanceof PrivacyExportTooLargeError) return new Response(e.message, { status: 413, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    if (e instanceof PrivacyError || e instanceof ZodError) return new Response("Introuvable", { status: 404 });
    throw e;
  }
}
