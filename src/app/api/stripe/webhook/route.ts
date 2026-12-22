import { readLimitedText } from "@/lib/http/limited-body";
import { verifyWebhook, webhookSecret } from "@/lib/billing/stripe-client";
import { handleStripeEvent } from "@/lib/services/billing/subscription-sync";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
const reply = (status: number) => new Response(null, { status, headers });

/**
 * Événements de Stripe (abonnement créé, payé, refusé, résilié). Seule la signature ouvre cette adresse ; le contenu ne
 * sert qu'à savoir quel abonnement relire chez Stripe. Une erreur répond 500 : Stripe renvoie l'événement plus tard.
 */
export async function POST(req: Request) {
  const secret = webhookSecret();
  if (!secret) return reply(503);
  const raw = await readLimitedText(req, 1_000_000);
  if (raw === null) return reply(413);
  if (!verifyWebhook(raw, req.headers.get("stripe-signature"), secret)) return reply(400);
  let event: unknown;
  try {
    event = JSON.parse(raw);
  } catch {
    return reply(400);
  }
  if (!event || typeof event !== "object") return reply(400);
  try {
    await handleStripeEvent(event);
    return reply(200);
  } catch (e) {
    console.error("[stripe] événement non traité", e);
    return reply(500);
  }
}
