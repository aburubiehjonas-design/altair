/** Menu et onglets d'une page, selon les droits, la société et l'application (voir `layout.tsx`). */
import type { currentBilling, requirePage } from "@/lib/auth/session";
import { sansPagesRefusees } from "@/lib/auth/droits-des-pages";
import { hasPermission } from "@/lib/auth/permissions";
import { storeAppTabs } from "@/lib/pwa/store-tabs";
import type { requestDashboardLayout, requestMyEmployee } from "./request-cache";
import { navigationFor } from "@/lib/shell/navigation";
import { isCentralPurchasing } from "@/lib/purchasing/central";
import { categoriesFor } from "@/lib/shell/categories";
import { MODULES, isModuleStarted } from "@/lib/modules/registry";
import { viewOf } from "@/lib/modules/packs";
import { storeAppAllows, type storeAppFromUserAgent } from "@/lib/pwa/store-apps";

/** Ce que la personne peut ouvrir ; rien ne mène vers « Accès refusé ». */
export function menuDeLaPage(
  s: Awaited<ReturnType<typeof requirePage>>,
  {
    me,
    layout,
    billing,
    storeApp,
  }: {
    me: Awaited<ReturnType<typeof requestMyEmployee>>;
    layout: Awaited<ReturnType<typeof requestDashboardLayout>> | null;
    billing: Awaited<ReturnType<typeof currentBilling>>;
    storeApp: ReturnType<typeof storeAppFromUserAgent>;
  },
) {
  // Menu et onglets calculés depuis les droits réels (MET-001/002, UX-004) : aucun lien vers « Accès refusé ».
  const nav = navigationFor(s.ctx, {
    hasEmployee: !!me,
    preset: layout?.saved ? layout.preset : null,
    view: viewOf(s.org),
    centralPurchasing: isCentralPurchasing(s.user),
  });
  // Compte ALTAIR du fondateur (société de test, audit admin v0.525) : ni pages de restaurant ni suivi des clients, seulement
  // Réglages, et aucun raccourci de restaurant (Résultat, Stock…) dans la barre du bas ; l'administration passe par « Admin ALTAIR » sous le logo, l'aide à un restaurant par « Se connecter ».
  const platformConsole = s.org.isTest && s.user.platformAdmin;
  const menuEntier = categoriesFor(
    nav.personal,
    nav.modules,
    (slug) => {
      const m = MODULES.find((x) => x.slug === slug);
      return !m || isModuleStarted(m);
    },
    {
      centralPurchasing: isCentralPurchasing(s.user),
      platformConsole,
      purchasingManage: hasPermission(s.ctx, "purchases.manage"),
      maintenance: hasPermission(s.ctx, "maintenance.view"),
      reglages: {
        members: hasPermission(s.ctx, "members.manage"),
        journal: hasPermission(s.ctx, "audit.view"),
        console: platformConsole,
        billing: !!billing && hasPermission(s.ctx, "structure.manage"),
      },
    },
  );
  const allCategories = sansPagesRefusees(s.ctx, menuEntier);
  // Application des stores (v0.333, « ALTAIR - HACCP »…) : seulement les pages de son module, et le bouton « Restaurant ».
  const categories = storeApp
    ? allCategories
        .map((c) => {
          const entries = c.entries.filter((e) => storeAppAllows(storeApp, e.href));
          return { ...c, entries, href: entries[0]?.href ?? c.href };
        })
        .filter((c) => c.entries.length)
    : allCategories;
  // Barre du bas d'une application des stores (v0.365) : les écrans de son module seulement, selon les droits ; avant, la
  // barre de l'ordinateur filtrée ne laissait souvent que « Menu ».
  const tabs = storeApp
    ? (storeAppTabs(storeApp.code, (p) => hasPermission(s.ctx, p), !!me) ??
      nav.tabs.filter((h) => storeAppAllows(storeApp, h)))
    : nav.tabs;
  return { nav, platformConsole, categories, tabs };
}
