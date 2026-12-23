import { currentSession } from "@/lib/auth/session";

/**
 * Compte et société ouverts dans ce navigateur, ou `null` si la session a expiré (v0.844). Sert à prévenir avant l'envoi
 * d'un formulaire resté longtemps ouvert, ou si un autre compte s'est connecté dans un autre onglet. Aucune autre donnée.
 */
export async function GET() {
  const s = await currentSession();
  return Response.json(
    { owner: s?.org ? `${s.user.id}:${s.org.id}` : null },
    { headers: { "Cache-Control": "no-store" } },
  );
}
