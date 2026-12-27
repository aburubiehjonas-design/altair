import { canGive } from "@/lib/administratif/droits";
import { routeSession } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { DomainError } from "@/lib/errors";
import { DEFAULT_PERIOD, PERIOD_CHOICES, controlByCode } from "@/lib/administratif/catalogue";
import { fileResponse, textResponse } from "@/lib/administratif/responses";
import { zipStream } from "@/lib/files/zip";
import { lastMonths } from "@/lib/services/administratif/administratif-board";
import { adminDossier, singleFile, printableDossier } from "@/lib/services/administratif/administratif-dossier";
import { consentedPieces } from "@/lib/services/administratif/administratif-share";
import { requestIp } from "@/lib/web/request-ip";

/**
 * Dossier d'un contrôle : ?e=<établissement>&c=<contrôle>&pieces=<codes>&p=<mois>&accord=1&format=zip|imprimer|voir.
 * « voir » ouvre une seule pièce : son fichier, ou un PDF qui rassemble ses fichiers.
 */
export async function GET(req: Request) {
  const s = await routeSession();
  if (!s?.ctx) return textResponse("Non authentifié", 401);
  if (!canGive(s.ctx)) return textResponse("Accès refusé", 403);
  const q = new URL(req.url).searchParams;
  const est = q.get("e") ?? "";
  const control = controlByCode(q.get("c") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(est) || !control) return textResponse("Paramètres invalides", 400);
  const n = PERIOD_CHOICES.find((x) => String(x.n) === q.get("p"))?.n ?? DEFAULT_PERIOD;
  const format = q.get("format");
  try {
    const out = await adminDossier(s.ctx, {
      establishmentId: est,
      pieces: consentedPieces([q.get("pieces") ?? control.pieces.join(",")], q.get("accord") === "1"),
      period: lastMonths(n),
      control,
      author: s.user.displayName || s.user.email,
      ip: requestIp(req),
      bare: format === "voir",
    });
    if (format === "voir" && out.files.length === 1) {
      const f = await singleFile(out.entries);
      if (f) return fileResponse(f.bytes, f.name, f.mime);
      return textResponse("Fichier introuvable.", 404);
    }
    if (format === "voir" || format === "imprimer")
      return fileResponse(
        await printableDossier(out.entries, out.fileName),
        out.fileName.replace(/\.zip$/, ".pdf"),
        "application/pdf",
      );
    return fileResponse(zipStream(out.entries), out.fileName, "application/zip", "attachment");
  } catch (e) {
    if (e instanceof PermissionDeniedError) return textResponse("Accès refusé", 403);
    if (e instanceof DomainError) return textResponse(e.message, 422);
    throw e;
  }
}
