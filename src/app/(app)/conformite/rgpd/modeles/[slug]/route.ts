import { routeSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { PrivacyError, privacyTemplate } from "@/lib/services/compliance/privacy";

/** Modèle RGPD en texte (UTF-8), bandeau « Modèle à valider par un professionnel » en tête. */
export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const s = await routeSession();
  if (!s?.ctx) return new Response("Non authentifié", { status: 401 });
  if (!hasPermission(s.ctx, "privacy.view")) return new Response("Accès refusé", { status: 403 });
  const { slug } = await params;
  try {
    const t = await privacyTemplate(s.ctx, slug);
    return new Response("﻿" + t.text.replace(/\n/g, "\r\n"), {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Content-Disposition": `attachment; filename="modele-${t.slug}-a-valider.txt"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (e) {
    if (e instanceof PrivacyError) return new Response("Modèle introuvable", { status: 404 });
    throw e;
  }
}
