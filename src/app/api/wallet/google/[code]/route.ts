import { markWallet, publicCard } from "@/lib/services/marketing/loyalty-cards";
import { googleWalletConfig } from "@/lib/wallet/config";
import { saveUrl } from "@/lib/wallet/google";
import { siteUrl } from "@/lib/site/url";
import { todayParis } from "@/lib/web/scope";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Renvoie vers « Ajouter à Google Wallet » avec la carte à jour (v0.571). 404 sans carte ou sans compte émetteur. */
export async function GET(_req: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const cfg = googleWalletConfig();
  const card = cfg ? await publicCard(code, todayParis()) : null;
  if (!cfg || !card) return new Response("Carte indisponible.", { status: 404 });
  const site = siteUrl().replace(/\/+$/, "");
  const url = saveUrl(card, cfg, site, `${site}/brand/icon-512.png`);
  await markWallet(code, "google");
  return new Response(null, { status: 302, headers: { Location: url, "Cache-Control": "no-store" } });
}
