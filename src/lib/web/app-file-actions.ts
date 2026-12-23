"use server";
import { cookies, headers } from "next/headers";
import { currentSession } from "@/lib/auth/session";
import { createAppFileToken, safeFilePath } from "@/lib/pwa/app-file-link";
import { browserOrigin } from "@/lib/pwa/app-files";
import { storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import { publicOrigin } from "@/lib/http/public-origin";
import { ESTABLISHMENT_COOKIE } from "@/lib/web/establishment-choice";
import { asText } from "@/lib/web/action-args";

/**
 * Lien d'un fichier ALTAIR pour le navigateur du téléphone (applications des stores, v0.590, AP-01/AP-02) : la personne
 * connectée dans l'application demande l'adresse exacte du fichier ; elle reçoit un lien signé de 5 minutes, ouvert
 * hors de la vue web. Les droits sont vérifiés à l'ouverture, comme pour un téléchargement dans le navigateur.
 */
export async function appFileLinkAction(href: string): Promise<{ url: string } | { error: string }> {
  href = asText(href);
  const h = await headers();
  if (!storeAppFromUserAgent(h.get("user-agent"))) return { error: "Réservé aux applications ALTAIR." };
  let path: string;
  try {
    const u = new URL(String(href ?? ""), "http://altair.local");
    path = `${u.pathname}${u.search}`;
  } catch {
    return { error: "Lien inconnu." };
  }
  if (!safeFilePath(path)) return { error: "Ce lien ne mène pas à un fichier ALTAIR." };
  const s = await currentSession();
  if (!s?.ctx) return { error: "Session expirée : reconnectez-vous puis touchez de nouveau le fichier." };
  if (s.tablet)
    return {
      error: "Sur un appareil partagé, ce fichier s'ouvre depuis un compte : ordinateur ou application connectée.",
    };
  if (s.assistance) return { error: "Pendant l'assistance, ouvrez ce fichier depuis l'ordinateur." };
  const token = createAppFileToken({
    u: s.user.id,
    o: s.ctx.organizationId,
    p: path,
    e: (await cookies()).get(ESTABLISHMENT_COOKIE)?.value ?? null,
  });
  return { url: `${browserOrigin(publicOrigin(h))}/ouvrir/${token}` };
}
