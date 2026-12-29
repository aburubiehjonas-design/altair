import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { duerpPdf, myDuerpVersion } from "@/lib/services/compliance/compliance-duerp-versions";
import { logGeneratedDownload } from "@/lib/services/core/file-downloads";
import { requestIp } from "@/lib/web/request-ip";

const text = (body: string, status: number) =>
  new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

/** Le salarié ouvre la dernière version publiée du document unique de son restaurant (Mon espace › Documents). */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return text("Non authentifié", 401);
  if (!hasPermission(s.ctx, "self.view")) return text("Accès refusé", 403);
  const row = await myDuerpVersion(s.ctx);
  if (!row) return text("Aucune version publiée. Demandez le document unique à votre responsable.", 404);
  const bytes = new Uint8Array(await duerpPdf(row));
  const fileName = `document-unique-v${row.versionNo}.pdf`;
  await logGeneratedDownload(s.ctx, {
    permission: "self.view",
    source: "generated_report",
    fileName,
    disposition: "inline",
    bytes,
    ip: requestIp(req),
  });
  return new Response(bytes, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${fileName}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
