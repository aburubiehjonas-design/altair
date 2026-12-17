import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { logGeneratedDownload } from "@/lib/services/core/file-downloads";
import { advanceAttestationPdf } from "@/lib/services/team/advance-attestation";
import { PayrollDeductionError } from "@/lib/services/team/payroll-deductions";
import { requestIp } from "@/lib/web/request-ip";

/** Attestation de versement d'un acompte (PDF, v0.295). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "team.sensitive")) return new Response("Accès refusé", { status: 403 });
  const { id } = await params;
  try {
    const { bytes, fileName } = await advanceAttestationPdf(s.ctx, id);
    await logGeneratedDownload(s.ctx, {
      permission: "team.sensitive",
      source: "generated_hr_document",
      fileName,
      disposition: "inline",
      bytes,
      ip: requestIp(req),
    });
    return new Response(Buffer.from(bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${fileName}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    if (e instanceof PayrollDeductionError) return new Response(e.message, { status: 404 });
    throw e;
  }
}
