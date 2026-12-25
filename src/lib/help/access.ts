import "server-only";
import { headers } from "next/headers";
import { hasPermission } from "@/lib/auth/permissions";
import type { currentSession } from "@/lib/auth/session";
import { PACK_CODES, PACK_LABEL, pathHidden, viewFor, viewOf } from "@/lib/modules/packs";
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
 * faute de droit : le geste d'un module masqué a sa propre réponse (`otherModuleGuide`).
 */
export async function lockedGuide(s: Ready, q: string): Promise<HelpGuide | null> {
  return searchHelp(q, await lockedGuides(s), 1).guides[0] ?? null;
}

/** Gestes des modules ouverts que les droits de ce compte ne permettent pas. */
export async function lockedGuides(s: Ready): Promise<HelpGuide[]> {
  const open = await opener(s);
  return guidesFor({ can: () => true, open }).filter((g) => !g.needs.every((p) => hasPermission(s.ctx, p)));
}

/**
 * « faire une commande » chez un restaurant qui n'a que HACCP : le geste existe, dans un module qu'il n'affiche pas. Avant,
 * l'aide répondait « Rien trouvé », ou un guide voisin sans rapport. Seulement si ce guide répond mieux que ceux du compte,
 * et jamais sur une tablette ni dans une application des stores, où l'on ne choisit pas ses modules.
 */
export async function otherModuleGuide(
  s: Ready,
  q: string,
  mine: readonly HelpGuide[],
): Promise<{ guide: HelpGuide; module: string } | null> {
  if (s.tablet || storeAppFromUserAgent((await headers()).get("user-agent"))) return null;
  const view = viewOf(s.org);
  const all = viewFor(PACK_CODES);
  const hidden = guidesFor({
    can: (p) => hasPermission(s.ctx, p),
    open: (path) => pathHidden(path, view) && !pathHidden(path, all),
  });
  const best = searchHelp(q, [...mine, ...hidden], 1).guides[0];
  if (!best || !hidden.includes(best)) return null;
  const pack = PACK_CODES.find((c) => !pathHidden(best.href, viewFor([c])));
  return pack ? { guide: best, module: PACK_LABEL[pack] } : null;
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
