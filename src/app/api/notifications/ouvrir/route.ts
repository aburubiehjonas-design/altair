import { currentSession } from "@/lib/auth/session";
import { loginUrlFor } from "@/lib/auth/return-path";
import { openTarget } from "@/lib/notify/notification-href";
import { moveSessionToOrganization } from "@/lib/services/account/session-organization";

const go = (to: string) => new Response(null, { status: 303, headers: { Location: to, "Cache-Control": "no-store" } });

/**
 * Notification touchée sur un téléphone rattaché à plusieurs sociétés (K-901) : ouvre la société de l'alerte, puis sa page.
 * Seulement une société dont la personne est membre, jamais pendant une assistance, et jamais depuis un lien posé sur un
 * autre site : la page s'ouvre alors sans changer de société.
 */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const org = q.get("societe") ?? "";
  const to = openTarget(q.get("vers"));
  const s = await currentSession();
  if (!s) return go(loginUrlFor(to.split(/[?#]/)[0]!));
  const foreign = ["cross-site", "same-site"].includes(req.headers.get("sec-fetch-site") ?? "");
  if (!foreign && !s.assistance && !s.tablet && s.ctx?.organizationId !== org && s.orgs.some((o) => o.id === org))
    await moveSessionToOrganization({ sessionId: s.sessionId, userId: s.user.id, organizationId: org });
  return go(to);
}
