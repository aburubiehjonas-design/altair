import { routeSession } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { exportOrganizationData } from "@/lib/services/account/organization-export";
import { zipStream } from "@/lib/files/zip";
import { requestIp } from "@/lib/web/request-ip";
import { ASSISTANCE_BLOCKED } from "@/lib/services/core/assistance-guard";

/** Export complet du compte (ZIP, AUTONOMIE-001) : propriétaire seulement, tracé (audit + journal des téléchargements). */
export async function GET(req: Request) {
  const s = await routeSession({ arret: true });
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  // Audit admin AA-04 (v0.602) : l'archive complète ne sort jamais pendant une assistance ALTAIR.
  if (s.assistance)
    return new Response(ASSISTANCE_BLOCKED, { status: 403, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  try {
    const out = await exportOrganizationData(s.ctx, { ip: requestIp(req) });
    return new Response(zipStream(out.entries), {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${out.fileName}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    if (e instanceof PermissionDeniedError)
      return new Response("Seul le propriétaire du compte peut tout télécharger.", {
        status: 403,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      });
    throw e;
  }
}
