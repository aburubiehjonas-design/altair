import { currentSession } from "@/lib/auth/session";
import { loginUrlFor } from "@/lib/auth/return-path";
import { companyKeyValid, companyReturnPath } from "@/lib/notify/company-link";
import { moveSessionToOrganization } from "@/lib/services/account/session-organization";

/**
 * Notification touchée, ou lien d'un e-mail, pour une personne de plusieurs sociétés (K-901) : ouvre la société de
 * l'alerte, puis sa page. Seulement une société dont la personne est membre, jamais pendant une assistance, et depuis un
 * autre site seulement avec la clé d'ALTAIR : sinon la page s'ouvre sans changer de société. Renvoie l'adresse à ouvrir.
 */
export async function openCompany(headers: Headers, org: string, key: string | null, to: string): Promise<string> {
  const foreign = ["cross-site", "same-site"].includes(headers.get("sec-fetch-site") ?? "");
  const trusted = !foreign || companyKeyValid(org, key);
  const s = await currentSession();
  if (!s) {
    const back = trusted && /^[0-9a-f-]{36}$/i.test(org) ? companyReturnPath(org, to) : null;
    return loginUrlFor(back ?? to.split(/[?#]/)[0]!);
  }
  if (trusted && !s.assistance && !s.tablet && s.ctx?.organizationId !== org && s.orgs.some((o) => o.id === org))
    await moveSessionToOrganization({ sessionId: s.sessionId, userId: s.user.id, organizationId: org });
  return to;
}
