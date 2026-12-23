import { readForm } from "@/lib/web/read-form";
import { clientIpFrom } from "@/lib/web/request-ip";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { zipStream } from "@/lib/files/zip";
import { countRecent, recordFailure } from "@/lib/services/core/auth";
import { ShareUnavailableError } from "@/lib/services/compliance/compliance-share";
import { RhInspectionError, publicRhShareDossier } from "@/lib/services/team/rh-inspection";

const text = (body: string, status: number) =>
  new Response(body, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });

/** Dossier ZIP du lien contrôleur RH (v0.394), demandé en POST pour que le jeton n'apparaisse jamais dans une URL. */
export async function POST(req: Request) {
  const ip = clientIpFrom(req.headers.get("x-forwarded-for")) ?? null;
  if ((await countRecent(ip, "share", 15)) >= 10) return text("Trop de tentatives : réessayez plus tard.", 429);
  const token = String((await readForm(req))?.get("token") ?? "");
  try {
    const out = await publicRhShareDossier(token, ip);
    return new Response(zipStream(out.entries), {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${out.fileName}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
      },
    });
  } catch (error) {
    if (error instanceof ShareUnavailableError || error instanceof PermissionDeniedError) {
      await recordFailure(ip, "share");
      return text("Ce lien n'est plus valable. Demandez un nouveau lien à l'établissement.", 410);
    }
    if (error instanceof RhInspectionError) return text(error.message, 422);
    throw error;
  }
}
