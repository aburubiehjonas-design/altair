/**
 * « Se déconnecter » (C13-148) : le navigateur oublie les photos et documents qu'il gardait pour aller plus vite. Sans cela,
 * ils se rouvraient par l'historique sur un appareil partagé, sans connexion. Aucune donnée lue ni écrite. Demandé par ALTAIR
 * seulement : un autre site ne peut pas ralentir l'affichage en vidant cette réserve.
 */
export function POST(req: Request) {
  const from = req.headers.get("sec-fetch-site");
  if (from !== null && from !== "same-origin") return new Response(null, { status: 403 });
  return new Response(null, { status: 204, headers: { "Clear-Site-Data": '"cache"', "Cache-Control": "no-store" } });
}
