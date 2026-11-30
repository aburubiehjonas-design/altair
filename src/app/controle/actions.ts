"use server";
import { requestMeta } from "@/lib/auth/session";
import { countRecent, recordFailure } from "@/lib/services/auth";
import { ShareUnavailableError, publicShareView } from "@/lib/services/compliance-share";
import { todayParis } from "@/lib/web/scope";

/** Jetons invalides tolérés par adresse IP sur 15 minutes avant blocage (choix ALTAIR). */
const MAX_BAD_TOKENS = 10;

export type ShareInfo = { establishment: string; inspector: string; label: string | null; createdByName: string; expiresAt: string;
  documents: { title: string; category: string; expiresOn: string | null }[]; generated: string[] };

export async function shareInfoAction(token: string): Promise<ShareInfo | null> {
  const { ip } = await requestMeta();
  if ((await countRecent(ip, "share", 15)) >= MAX_BAD_TOKENS) return null;
  try {
    const v = await publicShareView(String(token), todayParis(), ip);
    return { ...v, expiresAt: v.expiresAt.toISOString() };
  } catch (e) {
    if (e instanceof ShareUnavailableError) { await recordFailure(ip, "share"); return null; }
    console.error("[controle]", e);
    return null;
  }
}
