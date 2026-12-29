import { routeSession } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { DocError } from "@/lib/services/finance/business-docs-commun";
import { readDocumentFile } from "@/lib/services/finance/business-docs-lecture";
import { fileResponse, textResponse } from "@/lib/administratif/responses";
import { requestIp } from "@/lib/web/request-ip";

/** Fichier d'un document déposé (droits et confidentialité vérifiés par le service, téléchargement sensible tracé). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return textResponse("Non authentifié", 401);
  try {
    const f = await readDocumentFile(s.ctx, (await params).id, {
      versionId: new URL(req.url).searchParams.get("v"),
      ip: requestIp(req),
    });
    return fileResponse(new Uint8Array(f.data), f.fileName, f.mime);
  } catch (e) {
    if (e instanceof PermissionDeniedError) return textResponse("Accès refusé", 403);
    if (e instanceof DocError) return textResponse(e.message, 404);
    throw e;
  }
}
