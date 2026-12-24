import { unsubscribe } from "@/lib/services/marketing/marketing";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

/**
 * Désabonnement en un clic depuis la messagerie du client (bouton « Se désabonner » de Gmail, Apple Mail…),
 * en-tête List-Unsubscribe-Post (RFC 8058). Le jeton n'identifie qu'un envoi ; la réponse ne dit rien de plus.
 */
export async function POST(req: Request) {
  const token = new URL(req.url).searchParams.get("jeton") ?? "";
  try {
    await unsubscribe(token);
  } catch (e) {
    // Rien n'a été enregistré : le dire à la messagerie, au lieu de « pris en compte » alors que l'accord reste (C04-109).
    console.error("[desabonnement un clic]", e);
    return new Response("Erreur technique : réessayez dans un instant.", {
      status: 503,
      headers: { ...headers, "Content-Type": "text/plain; charset=utf-8", "Retry-After": "60" },
    });
  }
  return new Response("Désabonnement pris en compte.", {
    status: 200,
    headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" },
  });
}

/** Ouvert dans un navigateur : renvoie vers la page de désabonnement (confirmation par un bouton, jeton hors des journaux suivants). */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const token = url.searchParams.get("jeton") ?? "";
  return new Response(null, {
    status: 303,
    headers: { ...headers, Location: `/desabonnement#jeton=${encodeURIComponent(token)}` },
  });
}
