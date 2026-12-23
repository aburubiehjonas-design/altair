import { readForm } from "@/lib/web/read-form";
import { clientIpFrom } from "@/lib/web/request-ip";
import { zipStream } from "@/lib/files/zip";
import { HaccpError } from "@/lib/haccp/errors";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { countRecent, recordFailure } from "@/lib/services/core/auth";
import { ComplianceError } from "@/lib/services/compliance/compliance";
import { ShareUnavailableError, publicShareDossier } from "@/lib/services/compliance/compliance-share";
import { todayParis } from "@/lib/web/scope";

const text = (body: string, status: number) =>
  new Response(body, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });

/** Dossier ZIP du lien contrôleur, demandé en POST pour que le jeton n'apparaisse jamais dans une URL. */
export async function POST(req: Request) {
  const ip = clientIpFrom(req.headers.get("x-forwarded-for")) ?? null;
  if ((await countRecent(ip, "share", 15)) >= 10) return text("Trop de tentatives : réessayez plus tard.", 429);
  const token = String((await readForm(req))?.get("token") ?? "");
  const today = todayParis();
  try {
    const out = await publicShareDossier(token, today, ip);
    return new Response(zipStream(out.entries), {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="dossier-controle-${out.file.inspector.code}-${today}.zip"`,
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
    if (error instanceof ComplianceError || error instanceof HaccpError) return text(error.message, 422);
    throw error;
  }
}
