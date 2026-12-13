import { NextResponse } from "next/server";
import { recordScan } from "@/lib/services/influencers";
import { isBot, parisDay, tokenRe } from "@/lib/influence/rules";

/**
 * QR code d'un influenceur (v0.383) : compte le scan, puis ouvre la page du restaurant.
 * Une personne = un appareil compté une fois par jour (témoin sans donnée personnelle). Robots et aperçus de liens ignorés.
 */
export async function GET(req: Request, { params }: { params: Promise<{ jeton: string }> }) {
  const { jeton } = await params;
  if (!tokenRe.test(jeton)) return new Response("QR code invalide", { status: 404 });
  const today = parisDay();
  const cookieName = `altair_i_${jeton.slice(0, 12)}`;
  const seen = (req.headers.get("cookie") ?? "").split(/;\s*/).some((c) => c === `${cookieName}=${today}`);
  const counted = isBot(req.headers.get("user-agent")) || req.method !== "GET" ? true : await recordScan(jeton, !seen).catch((e) => { console.error("[influenceurs] scan", e); return true; });
  const res = NextResponse.redirect(new URL(`/influence/${jeton}`, req.url), 303);
  if (counted && !seen) res.cookies.set(cookieName, today, { path: `/i/${jeton}`, maxAge: 60 * 60 * 26, httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production" });
  res.headers.set("Cache-Control", "no-store");
  res.headers.set("X-Robots-Tag", "noindex");
  return res;
}
