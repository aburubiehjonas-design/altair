import { NextResponse, type NextRequest } from "next/server";
import { resolveBookingButton } from "@/lib/services/booking-channels";

export const dynamic = "force-dynamic";

/**
 * Lien à coller derrière le bouton « Réserver » d'Instagram, de Google ou du site : redirige vers le canal choisi dans ALTAIR
 * (page ALTAIR, TheFork, OpenTable ou Zenchef). Changer de canal dans ALTAIR suffit, le lien collé ne change jamais.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ jeton: string; emplacement: string }> }) {
  const { jeton, emplacement } = await params;
  let r: Awaited<ReturnType<typeof resolveBookingButton>> = null;
  try { r = await resolveBookingButton(jeton, emplacement); } catch (e) { console.error("[bouton réserver]", e); }
  // Aucun canal disponible : la page ALTAIR explique que la réservation en ligne est fermée (jamais de page d'erreur technique).
  const to = r ? (r.url.startsWith("/") ? new URL(r.url, req.nextUrl.origin) : new URL(r.url)) : new URL(`/reserver/${encodeURIComponent(jeton)}`, req.nextUrl.origin);
  const res = NextResponse.redirect(to, 302);
  res.headers.set("Cache-Control", "no-store");
  res.headers.set("Referrer-Policy", "no-referrer");
  return res;
}
