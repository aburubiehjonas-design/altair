import { routeSession } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { PayslipBatchError, payslipBatchPage } from "@/lib/services/team/payslip-batches";

/** Une page du PDF de paie déposé, pour la reconnaître avant de la classer (team.sensitive, consultation tracée). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string; n: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  const { id, n } = await params;
  try {
    const f = await payslipBatchPage(s.ctx, id, Number(n));
    return new Response(new Uint8Array(f.bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${f.fileName}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    if (e instanceof PayslipBatchError || e instanceof PermissionDeniedError)
      return new Response("Page introuvable", { status: 404 });
    console.error("[bulletins]", e);
    return new Response("Erreur technique", { status: 500 });
  }
}
