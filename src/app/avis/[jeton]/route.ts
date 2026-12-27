import { NextResponse, type NextRequest } from "next/server";
import { resolveReviewQr } from "@/lib/services/marketing/review-platforms";
import { requestIp } from "@/lib/web/request-ip";

export const dynamic = "force-dynamic";

const page = (message: string, status: number) =>
  new NextResponse(
    `<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><title>Avis</title><body style="font-family:system-ui;padding:2rem;color:#1f2937"><p>${message}</p></body></html>`,
    { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } },
  );

/**
 * QR code d'avis « équilibré » (v0.396) : redirige le client vers la plateforme qui manque le plus d'avis au moment du scan
 * (Google, Tripadvisor ou Facebook selon les liens enregistrés). Le QR imprimé ne change jamais.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ jeton: string }> }) {
  const { jeton } = await params;
  let r: Awaited<ReturnType<typeof resolveReviewQr>> = null;
  try {
    r = await resolveReviewQr(jeton, new Date(), undefined, requestIp(req));
  } catch (e) {
    // Panne chez nous : « réessayez », jamais « plus actif » au sujet d'un QR imprimé qui marche (C04-286).
    console.error("[qr avis]", e);
    return page(
      'La page d\'avis ne s\'ouvre pas pour le moment.</p><p><a href="" style="display:inline-block;padding:.75rem 0;color:#1f2937">Réessayer</a>',
      503,
    );
  }
  if (!r) {
    return page("Ce lien d'avis n'est plus actif. Merci de votre visite !", 404);
  }
  const res = NextResponse.redirect(new URL(r.url), 302);
  res.headers.set("Cache-Control", "no-store");
  res.headers.set("Referrer-Policy", "no-referrer");
  res.headers.set("X-Robots-Tag", "noindex");
  return res;
}
