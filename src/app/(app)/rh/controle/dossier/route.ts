import { routeSession } from "@/lib/auth/session";
import { PermissionDeniedError, hasPermission } from "@/lib/auth/permissions";
import { zipStream } from "@/lib/files/zip";
import { RhInspectionError, rhInspectionDossier } from "@/lib/services/team/rh-inspection";
import { requestIp } from "@/lib/web/request-ip";

/** Dossier de contrôle URSSAF / inspection du travail en ZIP (?e=établissement&org=urssaf|inspection_travail&du=AAAA-MM&au=AAAA-MM), v0.394. */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "team.manage")) return new Response("Accès refusé", { status: 403 });
  const q = new URL(req.url).searchParams;
  const est = q.get("e") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(est)) return new Response("Paramètres invalides", { status: 400 });
  try {
    const out = await rhInspectionDossier(
      s.ctx,
      est,
      q.get("org") ?? "",
      { from: q.get("du") ?? "", to: q.get("au") ?? "" },
      { author: s.user.displayName || s.user.email, ip: requestIp(req) },
    );
    return new Response(zipStream(out.entries), {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${out.fileName}"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    if (e instanceof PermissionDeniedError) return new Response("Accès refusé", { status: 403 });
    if (e instanceof RhInspectionError)
      return new Response(e.message, { status: 422, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    throw e;
  }
}
