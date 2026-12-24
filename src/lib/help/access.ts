import "server-only";
import { headers } from "next/headers";
import { hasPermission } from "@/lib/auth/permissions";
import type { currentSession } from "@/lib/auth/session";
import { pathHidden, viewOf } from "@/lib/modules/packs";
import { isCentralPurchasing, isCentralPurchasingPath } from "@/lib/purchasing/central";
import { storeAppAllows, storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import { canSearch } from "@/lib/shell/navigation";
import { tabletOwnsPath } from "@/lib/services/account/tablets";
import { guidesFor, searchHelp, type HelpGuide } from ".";

type Session = NonNullable<Awaited<ReturnType<typeof currentSession>>>;
type Ready = Session & { ctx: NonNullable<Session["ctx"]>; org: NonNullable<Session["org"]> };

/**
 * Guides de ce compte sur cet appareil : ses droits, les modules de son abonnement, et les pages que l'application des
 * stores ou la tablette sait ouvrir. Un guide proposé mène donc toujours à une page qui s'ouvre.
 */
export async function guidesOf(s: Ready): Promise<HelpGuide[]> {
  return guidesFor({ can: (p) => hasPermission(s.ctx, p), open: await opener(s) });
}

/**
 * Question sans réponse parce que le geste existe mais pas pour ce compte : le dire, au lieu de « Rien trouvé ». Seulement
 * faute de droit : un module absent de l'abonnement n'est pas cité.
 */
export async function lockedGuide(s: Ready, q: string): Promise<HelpGuide | null> {
  const open = await opener(s);
  const locked = guidesFor({ can: () => true, open }).filter((g) => !g.needs.every((p) => hasPermission(s.ctx, p)));
  return searchHelp(q, locked, 1).guides[0] ?? null;
}

async function opener(s: Ready): Promise<(path: string) => boolean> {
  const view = viewOf(s.org);
  const central = isCentralPurchasing(s.user);
  const app = storeAppFromUserAgent((await headers()).get("user-agent"));
  const mode = s.tablet?.device.mode ?? null;
  return (path) =>
    !pathHidden(path, view) &&
    (path !== "/recherche" || (!s.tablet && canSearch(s.ctx))) &&
    (central || !isCentralPurchasingPath(path)) &&
    (!app || storeAppAllows(app, path)) &&
    (!mode || tabletOwnsPath(mode, path));
}
