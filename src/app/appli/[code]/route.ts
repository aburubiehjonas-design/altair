import { STORE_APPS } from "@/lib/pwa/store-apps";
import { redirectTo } from "@/lib/http/redirect";
import { SITE_HOME } from "@/lib/site/nav";
import { STORE_APPS_ANCHOR, storeUrlFor } from "@/lib/site/stores";

/**
 * Lien de téléchargement d'une application ALTAIR (QR code de Aide › Applications, v0.633.2), public, sans compte.
 * Téléphone : la fiche de l'application sur sa boutique (App Store ou Google Play, adresses de `src/lib/site/stores.ts`).
 * Ordinateur ou application inconnue : l'encart des applications du site public, avec les deux boutons.
 */
export function GET(req: Request, ctx: { params: Promise<{ code: string }> }) {
  return ctx.params.then(({ code }) => {
    const app = STORE_APPS.find((a) => a.code === code);
    const url = app ? storeUrlFor(app.bundleId, req.headers.get("user-agent")) : null;
    if (url) return new Response(null, { status: 302, headers: { Location: url, "Cache-Control": "no-store" } });
    return redirectTo(`${SITE_HOME}#${STORE_APPS_ANCHOR}`, 302, { "Cache-Control": "no-store" });
  });
}
