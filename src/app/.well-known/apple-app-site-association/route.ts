import { appleAppSiteAssociation } from "@/lib/pwa/app-links";

/** Liens universels et mots de passe des applis iPhone (AP2-03, v0.761). 404 tant que l'équipe Apple n'est pas réglée. */
export function GET() {
  const body = appleAppSiteAssociation(process.env.ALTAIR_APNS_TEAM_ID);
  if (!body) return new Response("Introuvable", { status: 404 });
  return Response.json(body, { headers: { "Cache-Control": "public, max-age=3600" } });
}
