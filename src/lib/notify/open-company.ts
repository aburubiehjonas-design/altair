import { currentSession } from "@/lib/auth/session";
import { loginUrlFor } from "@/lib/auth/return-path";
import { companyKeyValid, companyReturnPath } from "@/lib/notify/company-link";
import { markTouchedNotification } from "@/lib/services/core/feedback";
import { moveSessionToOrganization } from "@/lib/services/account/session-organization";

/**
 * Notification touchée, ou lien d'un e-mail, pour une personne de plusieurs sociétés (K-901) : ouvre la société de
 * l'alerte, puis sa page. Seulement une société dont la personne est membre, jamais pendant une assistance, et depuis un
 * autre site seulement avec la clé d'ALTAIR : sinon la page s'ouvre sans changer de société. Renvoie l'adresse à ouvrir.
 */
export async function openCompany(
  headers: Headers,
  org: string,
  key: string | null,
  to: string,
  notice?: string | null,
): Promise<string> {
  const foreign = ["cross-site", "same-site"].includes(headers.get("sec-fetch-site") ?? "");
  const trusted = !foreign || companyKeyValid(org, key);
  const s = await currentSession();
  if (!s) {
    const known = trusted && /^[0-9a-f-]{36}$/i.test(org) ? org : null;
    // Page simple, sans société ni alerte : son adresse suffit.
    const back = known || notice || to.includes("?") ? companyReturnPath(known, to, notice) : null;
    return loginUrlFor(back ?? to.split(/[?#]/)[0]!);
  }
  if (trusted && !s.assistance && !s.tablet && s.ctx?.organizationId !== org && s.orgs.some((o) => o.id === org))
    await moveSessionToOrganization({ sessionId: s.sessionId, userId: s.user.id, organizationId: org });
  // Alerte ouverte depuis son e-mail : lue, sauf si c'est le support ou une tablette qui regarde.
  if (notice && !s.assistance && !s.tablet)
    await markTouchedNotification(s.user.id, notice).catch((e) =>
      console.warn("[notifications] alerte ouverte depuis son e-mail, non marquée lue", e),
    );
  return to;
}
