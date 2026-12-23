import "server-only";
import { headers } from "next/headers";
import { hasPermission } from "@/lib/auth/permissions";
import type { currentSession } from "@/lib/auth/session";
import { pathHidden, viewOf } from "@/lib/modules/packs";
import { isCentralPurchasing, isCentralPurchasingPath } from "@/lib/purchasing/central";
import { storeAppAllows, storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import { tabletOwnsPath } from "@/lib/services/account/tablets";
import { guidesFor, type HelpGuide } from ".";

type Session = NonNullable<Awaited<ReturnType<typeof currentSession>>>;
type Ready = Session & { ctx: NonNullable<Session["ctx"]>; org: NonNullable<Session["org"]> };

/**
 * Guides de ce compte sur cet appareil : ses droits, les modules de son abonnement, et les pages que l'application des
 * stores ou la tablette sait ouvrir. Un guide proposé mène donc toujours à une page qui s'ouvre.
 */
export async function guidesOf(s: Ready): Promise<HelpGuide[]> {
  const view = viewOf(s.org);
  const central = isCentralPurchasing(s.user);
  const app = storeAppFromUserAgent((await headers()).get("user-agent"));
  const mode = s.tablet?.device.mode ?? null;
  return guidesFor({
    can: (p) => hasPermission(s.ctx, p),
    open: (path) =>
      !pathHidden(path, view) &&
      (central || !isCentralPurchasingPath(path)) &&
      (!app || storeAppAllows(app, path)) &&
      (!mode || tabletOwnsPath(mode, path)),
  });
}
