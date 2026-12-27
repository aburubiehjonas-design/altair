import "server-only";
import { cache } from "react";
import { headers } from "next/headers";
import { hasPermission } from "@/lib/auth/permissions";
import type { currentSession } from "@/lib/auth/session";
import { logged } from "@/lib/fallback";
import { equipeDansHaccp } from "@/lib/haccp/hors-pack";
import { PACK_CODES, PACK_LABEL, pathHidden, viewFor, viewOf } from "@/lib/modules/packs";
import { isCentralPurchasing, isCentralPurchasingPath } from "@/lib/purchasing/central";
import { STORE_APPS, storeAppAllows, storeAppFromUserAgent, storeAppOwns } from "@/lib/pwa/store-apps";
import { canSearch } from "@/lib/shell/navigation";
import { listEstablishments } from "@/lib/services/account/structure";
import { tabletAllowedPath } from "@/lib/services/account/tablets";
import { dansLeDelai } from "@/lib/delai";
import { myEmployee } from "@/lib/services/team/my-employee";
import { siteUrl } from "@/lib/site/url";
import { SALARIE_GUIDES, guidesFor, guidesForPage, searchHelp, type HelpGuide } from ".";

type Session = NonNullable<Awaited<ReturnType<typeof currentSession>>>;
type Ready = Session & { ctx: NonNullable<Session["ctx"]>; org: NonNullable<Session["org"]> };

/**
 * Guides de ce compte sur cet appareil : ses droits, les modules de son abonnement, et les pages que l'application des
 * stores ou la tablette sait ouvrir. Un guide proposé mène donc toujours à une page qui s'ouvre.
 */
export async function guidesOf(s: Ready): Promise<HelpGuide[]> {
  return guidesFor({ can: (p) => hasPermission(s.ctx, p), open: await opener(s) }).filter(await fits(s));
}

/**
 * Contre-audit du 25/12 (CA17-11, CA17-12) : le droit ne suffit pas toujours. Un compte sans fiche salarié n'a ni congés ni
 * bulletins à lui, et « Nouvelle campagne » n'existe qu'avec plusieurs restaurants.
 */
const fits = cache(async (s: Ready): Promise<(g: HelpGuide) => boolean> => {
  // Base muette : mieux vaut un guide de trop que pas d'aide.
  const [me, several] = await Promise.all([
    hasPermission(s.ctx, "self.view")
      ? dansLeDelai(myEmployee(s.ctx)).then((e) => !!e, logged("aide", true))
      : Promise.resolve(false),
    dansLeDelai(listEstablishments(s.ctx)).then((l) => l.length > 1, logged("aide", true)),
  ]);
  const team = !s.tablet && equipeDansHaccp(viewOf(s.org));
  return (g) =>
    (g.area !== "salarie" || me) &&
    (g.when !== "plusieurs-restaurants" || several) &&
    (g.when !== "equipe-dans-haccp" || team);
});

/** Gestes de Mon espace d'un responsable qui a aussi sa fiche salarié : pour lui, à côté des gestes de l'équipe. */
export async function myOwnGuides(s: Ready): Promise<HelpGuide[]> {
  if (s.tablet || !hasPermission(s.ctx, "team.view")) return [];
  const mine = guidesFor({ can: (p) => hasPermission(s.ctx, p), open: await opener(s) }, SALARIE_GUIDES);
  return mine.filter(await fits(s));
}

/**
 * Le geste existe mais pas pour ce compte : le dire, au lieu de « Rien trouvé » ou d'un guide voisin (tour 51 : « fusionner
 * deux pdf » menait à « Réunir deux fiches client »). Seulement si ce guide répond mieux que ceux du compte, et faute de
 * droit : le geste d'un module masqué a sa propre réponse (`otherModuleGuide`).
 */
export async function lockedGuide(s: Ready, q: string, mine: readonly HelpGuide[]): Promise<HelpGuide | null> {
  const locked = await lockedGuides(s);
  const best = searchHelp(q, [...mine, ...locked], 1).guides[0];
  return best && locked.includes(best) ? best : null;
}

/** Gestes des modules ouverts que les droits de ce compte ne permettent pas. */
export async function lockedGuides(s: Ready): Promise<HelpGuide[]> {
  const open = await opener(s);
  const suits = await fits(s);
  return guidesFor({ can: () => true, open }).filter((g) => suits(g) && !g.needs.every((p) => hasPermission(s.ctx, p)));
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

/** Où faire un geste que l'application des stores n'ouvre pas : une autre application, et toujours l'adresse sur le site. */
export type Elsewhere = { app: string | null; url: string };

/**
 * Tour 37 : dans l'application MARKETING, « voir mes statistiques Instagram » répondait « Rien trouvé », et le guide ouvert
 * par un lien disait « Votre rôle ne l'ouvre pas ». Le compte en a le droit : la page est seulement ailleurs.
 */
export async function elsewhere(s: Ready, guide: HelpGuide): Promise<Elsewhere | null> {
  return (await outside(s)).includes(guide) ? placeOf(guide) : null;
}

/** Même réponse pour une question, seulement si ce guide répond mieux que ceux de l'application. */
export async function elsewhereGuide(
  s: Ready,
  q: string,
  mine: readonly HelpGuide[],
): Promise<{ guide: HelpGuide; place: Elsewhere } | null> {
  const out = await outside(s);
  if (!out.length) return null;
  const best = searchHelp(q, [...mine, ...out], 1).guides[0];
  return best && out.includes(best) ? { guide: best, place: placeOf(best) } : null;
}

const placeOf = (g: HelpGuide): Elsewhere => ({
  app: STORE_APPS.find((a) => storeAppOwns(a, g.href))?.storeName ?? null,
  url: `${siteUrl().replace(/\/+$/, "")}${g.href}`,
});

/** Guides permis à ce compte, dans un module affiché, que cette application des stores n'ouvre pas. */
async function outside(s: Ready): Promise<HelpGuide[]> {
  const app = storeAppFromUserAgent((await headers()).get("user-agent"));
  if (!app || s.tablet) return [];
  const view = viewOf(s.org);
  const central = isCentralPurchasing(s.user);
  return guidesFor({
    can: (p) => hasPermission(s.ctx, p),
    open: (path) =>
      !pathHidden(path, view) &&
      path !== "/recherche" &&
      (central || !isCentralPurchasingPath(path)) &&
      !storeAppAllows(app, path),
  });
}

/** Pages de Mon espace gardées sous « /moi » pour les applications PLANNING et POINTEUSE. */
const MY_PAGES: Record<string, string> = {
  "/moi": "/mon-planning/equipe",
  "/moi/equipe": "/mon-planning/equipe",
  "/moi/pointer": "/mon-planning/pointer",
};

/**
 * Aide d'une page « /moi » (tour 37) : les gestes du salarié, même pour un responsable qui y pointe. Un lien que
 * l'application n'ouvre pas est remplacé par la page elle-même : le volet n'affiche alors pas de bouton.
 */
export async function mySpaceGuides(s: Ready, path: string): Promise<{ page: string; guides: HelpGuide[] } | null> {
  if (path !== "/moi" && !path.startsWith("/moi/")) return null;
  const page = path.startsWith("/moi/signer/") ? "/mon-planning/documents/signer/1" : MY_PAGES[path];
  if (!page) return null;
  const app = storeAppFromUserAgent((await headers()).get("user-agent"));
  const mine = guidesFor({ can: (p) => hasPermission(s.ctx, p), open: () => true }, SALARIE_GUIDES);
  return {
    page,
    guides: guidesForPage(page, mine).map((g) => ({
      ...g,
      href: g.href === page || (app && !storeAppAllows(app, g.href)) ? path : g.href,
    })),
  };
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
    // Tour 37 : le dossier PDF et les appareils sont dans le module, mais refusés sur la tablette : leur guide y menait quand même.
    (!mode || tabletAllowedPath(mode, true, path));
}
