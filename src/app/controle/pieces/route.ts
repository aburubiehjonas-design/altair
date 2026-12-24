import { readForm } from "@/lib/web/read-form";
import { clientIpFrom } from "@/lib/web/request-ip";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { DomainError } from "@/lib/errors";
import { fileResponse, textResponse } from "@/lib/administratif/responses";
import { zipStream } from "@/lib/files/zip";
import { countRecent, recordFailure } from "@/lib/services/core/auth";
import { opensAsPdf, printableDossier, singleFile } from "@/lib/services/administratif/administratif-dossier";
import { publicAdminShareDossier } from "@/lib/services/administratif/administratif-share";
import { ShareUnavailableError } from "@/lib/services/compliance/compliance-share";

/** Dossier Administratif vu par le contrôleur (v0.797) : tout en ZIP, ou une pièce (ses fichiers réunis en un PDF). En POST, le jeton ne passe jamais dans une adresse. */
export async function POST(req: Request) {
  const ip = clientIpFrom(req.headers.get("x-forwarded-for")) ?? null;
  if ((await countRecent(ip, "share", 15)) >= 10) return textResponse("Trop de tentatives : réessayez plus tard.", 429);
  const form = await readForm(req);
  if (!form) return textResponse("Requête invalide.", 400);
  const piece = String(form.get("piece") ?? "") || null;
  try {
    const out = await publicAdminShareDossier(String(form.get("token") ?? ""), piece, ip);
    if (piece && out.files.length === 1) {
      const f = await singleFile(out.entries);
      return f ? fileResponse(f.bytes, f.name, f.mime) : textResponse("Fichier introuvable.", 404);
    }
    if (piece && opensAsPdf(out))
      return fileResponse(
        await printableDossier(out.entries, out.given[0]!.label),
        out.fileName.replace(/\.zip$/, ".pdf"),
        "application/pdf",
      );
    return fileResponse(zipStream(out.entries), out.fileName, "application/zip", "attachment");
  } catch (e) {
    if (e instanceof ShareUnavailableError || e instanceof PermissionDeniedError) {
      await recordFailure(ip, "share");
      return textResponse("Ce lien n'est plus valable. Demandez un nouveau lien à l'établissement.", 410);
    }
    if (e instanceof DomainError) return textResponse(e.message, 422);
    throw e;
  }
}
