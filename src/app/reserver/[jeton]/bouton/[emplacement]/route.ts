import { NextResponse, type NextRequest } from "next/server";
import { resolveBookingButton } from "@/lib/services/reservations/booking-channels";
import { redirectTo } from "@/lib/http/redirect";

export const dynamic = "force-dynamic";

/**
 * Lien à coller derrière le bouton « Réserver » d'Instagram, de Google ou du site : redirige vers le canal choisi dans ALTAIR
 * (page ALTAIR, TheFork, OpenTable ou Zenchef). Changer de canal dans ALTAIR suffit, le lien collé ne change jamais.
 */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ jeton: string; emplacement: string }> }) {
  const { jeton, emplacement } = await params;
  let r: Awaited<ReturnType<typeof resolveBookingButton>> = null;
  try {
    r = await resolveBookingButton(jeton, emplacement);
  } catch (e) {
    console.error("[bouton réserver]", e);
  }
  // Aucun canal disponible : la page ALTAIR explique que la réservation en ligne est fermée (jamais de page d'erreur technique).
  // Page ALTAIR : chemin relatif (l'adresse d'écoute du serveur n'est pas celle du site, voir redirectTo).
  const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
  if (!r) return redirectTo(`/reserver/${encodeURIComponent(jeton)}`, 302, headers);
  if (r.url.startsWith("/")) return redirectTo(r.url, 302, headers);
  const res = NextResponse.redirect(new URL(r.url), 302);
  for (const [k, v] of Object.entries(headers)) res.headers.set(k, v);
  return res;
}
