import { recordOpen } from "@/lib/services/marketing/marketing";

export const dynamic = "force-dynamic";

/** GIF transparent 1×1. */
const GIF = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");

/**
 * Pixel d'ouverture d'une campagne (v0.570). Présent seulement dans les e-mails des clients qui ont accepté la mesure ;
 * rien n'est noté si l'accord a été retiré depuis. La réponse est toujours la même image (le jeton ne révèle rien).
 */
export async function GET(_req: Request, { params }: { params: Promise<{ jeton: string }> }) {
  const { jeton } = await params;
  try {
    await recordOpen(jeton);
  } catch (e) {
    console.error("[campagne ouverture]", e);
  }
  return new Response(GIF, {
    status: 200,
    headers: {
      "Content-Type": "image/gif",
      "Cache-Control": "no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  });
}
