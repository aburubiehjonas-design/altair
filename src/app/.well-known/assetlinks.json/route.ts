import { androidAssetLinks } from "@/lib/pwa/app-links";

/** Liens d'applis Android (AP2-03, v0.761). 404 tant que l'empreinte du certificat Google Play n'est pas réglée. */
export function GET() {
  const body = androidAssetLinks(process.env.ALTAIR_ANDROID_CERT_SHA256);
  if (!body) return new Response("Introuvable", { status: 404 });
  return Response.json(body, { headers: { "Cache-Control": "public, max-age=3600" } });
}
