"use server";
import { requestMeta } from "@/lib/auth/session";
import { countRecent, recordFailure } from "@/lib/services/core/auth";
import { ShareUnavailableError, publicShareView } from "@/lib/services/compliance/compliance-share";
import { publicHaccpShareView, shareScopeOf } from "@/lib/services/haccp/haccp-inspector-share";
import type { HaccpCoolingSummary, HaccpShareCount } from "@/lib/services/haccp/haccp-period-summary";
import { publicAdminShareView } from "@/lib/services/administratif/administratif-share";
import { publicRhShareView } from "@/lib/services/team/rh-inspection";
import { todayParis } from "@/lib/web/scope";
import { asText } from "@/lib/web/action-args";

/** Jetons invalides tolérés par adresse IP sur 15 minutes avant blocage (choix ALTAIR). */
const MAX_BAD_TOKENS = 10;

export type ShareInfo =
  | {
      kind: "conformite";
      establishment: string;
      inspector: string;
      label: string | null;
      createdByName: string;
      expiresAt: string;
      documents: { title: string; category: string; expiresOn: string | null }[];
      generated: string[];
    }
  | {
      kind: "haccp";
      establishment: string;
      label: string | null;
      createdByName: string;
      expiresAt: string;
      from: string;
      to: string;
      counts: HaccpShareCount[];
      cooling: HaccpCoolingSummary;
      corrective: { total: number; open: number };
    }
  | {
      kind: "rh";
      establishment: string;
      inspector: string;
      label: string | null;
      createdByName: string;
      expiresAt: string;
      period: string;
      months: string[];
      employees: { name: string; position: string; contract: string; hiredOn: string; leftOn: string | null }[];
      pieces: { label: string; ready: number }[];
    }
  | {
      kind: "administratif";
      establishment: string;
      control: string;
      createdByName: string;
      expiresAt: string;
      /** `null` : aucune pièce du dossier ne suit une période (C06-461). */
      period: string | null;
      pieces: { code: string; label: string; hint: string }[];
    };

export async function shareInfoAction(token: string): Promise<ShareInfo | null> {
  token = asText(token);
  const { ip } = await requestMeta();
  if ((await countRecent(ip, "share", 15)) >= MAX_BAD_TOKENS) return null;
  try {
    // Accès contrôleur HACCP (v0.263) : synthèse HACCP seulement ; sinon dossier de l'organisme (module Conformité).
    const scope = await shareScopeOf(String(token));
    // Dossier contrôle URSSAF / inspection du travail (v0.394).
    if (scope === "rh") {
      const r = await publicRhShareView(String(token), ip);
      return { kind: "rh", ...r, expiresAt: r.expiresAt.toISOString() };
    }
    if (scope === "administratif") {
      const a = await publicAdminShareView(String(token), ip);
      return { kind: "administratif", ...a, expiresAt: a.expiresAt.toISOString() };
    }
    if (scope === "haccp") {
      const h = await publicHaccpShareView(String(token), ip);
      return { kind: "haccp", ...h, expiresAt: h.expiresAt.toISOString() };
    }
    const v = await publicShareView(String(token), todayParis(), ip);
    return { kind: "conformite", ...v, expiresAt: v.expiresAt.toISOString() };
  } catch (e) {
    if (e instanceof ShareUnavailableError) {
      await recordFailure(ip, "share");
      return null;
    }
    // Panne passagère : la page propose « Réessayer », jamais « Ce lien n'est plus valable ».
    console.error("[controle]", e);
    throw e;
  }
}
