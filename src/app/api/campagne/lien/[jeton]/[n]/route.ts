import { recordClick } from "@/lib/services/marketing/marketing";
import { siteUrl } from "@/lib/site/url";

export const dynamic = "force-dynamic";

/**
 * Lien suivi d'une campagne (v0.570) : renvoie vers le n-ième lien du message d'origine (jamais vers une adresse
 * prise dans la requête : pas de redirection ouverte). Le clic n'est noté que si le client accepte toujours la mesure.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ jeton: string; n: string }> }) {
  const { jeton, n } = await params;
  let url: string | null = null;
  try {
    url = /^\d{1,3}$/.test(n) ? await recordClick(jeton, Number(n)) : null;
  } catch (e) {
    console.error("[campagne lien]", e);
  }
  return new Response(null, {
    status: 302,
    headers: {
      Location: url ?? siteUrl(),
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}
