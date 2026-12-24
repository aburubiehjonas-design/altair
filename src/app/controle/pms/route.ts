import { readForm } from "@/lib/web/read-form";
import { clientIpFrom } from "@/lib/web/request-ip";
import { HaccpError } from "@/lib/haccp/errors";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { countRecent, recordFailure } from "@/lib/services/core/auth";
import { ShareUnavailableError } from "@/lib/services/compliance/compliance-share";
import { publicHaccpSharePms } from "@/lib/services/haccp/haccp-inspector-share";
import { publicOrigin } from "@/lib/http/public-origin";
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
const slug = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase();

/** Plan de maîtrise sanitaire de l'accès contrôleur (v0.390), demandé en POST pour que le jeton n'apparaisse jamais dans une URL. */
export async function POST(req: Request) {
  const ip = clientIpFrom(req.headers.get("x-forwarded-for")) ?? null;
  if ((await countRecent(ip, "share", 15)) >= 10) return text("Trop de tentatives : réessayez plus tard.", 429);
  const token = String((await readForm(req))?.get("token") ?? "");
  try {
    const d = await publicHaccpSharePms(token, publicOrigin(req.headers), ip);
    return new Response(new Uint8Array(d.bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="plan-maitrise-sanitaire-${slug(d.establishmentName)}-${todayParis()}.pdf"`,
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
    if (error instanceof HaccpError) return text(error.message, 422);
    throw error;
  }
}
