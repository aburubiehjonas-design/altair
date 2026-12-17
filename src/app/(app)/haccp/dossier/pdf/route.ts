import { routeSession } from "@/lib/auth/session";
import { logGeneratedDownload } from "@/lib/services/core/file-downloads";
import { requestIp } from "@/lib/web/request-ip";
import { hasPermission, PermissionDeniedError } from "@/lib/auth/permissions";
import { HaccpError } from "@/lib/haccp/errors";
import { dossierPeriodError } from "@/lib/services/haccp/haccp-dossier";
import { sealedHaccpDossier } from "@/lib/services/haccp/haccp-seal";
import { todayParis } from "@/lib/web/scope";
import { publicOrigin } from "@/lib/http/public-origin";

const isDate = (v: string | null): v is string =>
  !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
const slug = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase();

/** Dossier HACCP scellé en PDF pour un établissement et une période (un an au plus) : QR de vérification, empreinte conservée. */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "haccp.view")) return new Response("Accès refusé", { status: 403 });
  const sp = new URL(req.url).searchParams;
  const e = sp.get("e") ?? "",
    from = sp.get("from"),
    to = sp.get("to");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(e))
    return new Response("Établissement invalide.", {
      status: 400,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  if (!isDate(from) || !isDate(to))
    return new Response("Période invalide.", { status: 400, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  const period = { from, to };
  const err = dossierPeriodError(period);
  if (err) return new Response(err, { status: 400, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  try {
    const origin = publicOrigin(req.headers);
    const d = await sealedHaccpDossier(s.ctx, e, period, origin);
    const fileName = `dossier-haccp-${slug(d.establishmentName)}-${from}-${to}-${todayParis()}.pdf`;
    await logGeneratedDownload(s.ctx, {
      permission: "haccp.view",
      source: "generated_report",
      fileName,
      disposition: "attachment",
      bytes: new Uint8Array(d.bytes),
      ip: requestIp(req),
    });
    return new Response(new Uint8Array(d.bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    // Refus métier (période trop chargée, établissement introuvable…) : le motif est transmis tel quel, il dit quoi faire.
    if (error instanceof HaccpError)
      return new Response(error.message, {
        status: 422,
        headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
      });
    if (error instanceof PermissionDeniedError)
      return new Response("Accès refusé", { status: 403, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    throw error;
  }
}
