import "server-only";
import { headers } from "next/headers";
import { sansPagesRefusees } from "@/lib/auth/droits-des-pages";
import { dansLeDelai } from "@/lib/delai";
import { hasPermission } from "@/lib/auth/permissions";
import { currentBilling, type requirePage } from "@/lib/auth/session";
import { logged } from "@/lib/fallback";
import { MODULES, isModuleStarted } from "@/lib/modules/registry";
import { moduleVisible, viewOf } from "@/lib/modules/packs";
import { isCentralPurchasing } from "@/lib/purchasing/central";
import { categoriesFor, type NavCategory } from "@/lib/shell/categories";
import { settingsFor, type SettingEntry } from "@/lib/shell/settings-index";
import { navigationFor } from "@/lib/shell/navigation";
import { storeAppFromUserAgent } from "@/lib/pwa/store-apps";

/**
 * Catégories du menu d'un compte, calculées comme dans le layout (droits, packs, centrale d'achat, console ALTAIR) :
 * utilisées par la recherche et « Mes modules » (audit 100/100 C-12, C-13) pour ne jamais proposer une page refusée.
 */
export async function menuCategories(s: Awaited<ReturnType<typeof requirePage>>): Promise<NavCategory[]> {
  // Abonnement ALTAIR : dans le menu d'un compte concerné, donc trouvable aussi. En panne, le reste du menu s'affiche.
  // Jamais dans une application des stores (ni prix, ni achat).
  const billing =
    hasPermission(s.ctx, "structure.manage") &&
    !storeAppFromUserAgent((await headers()).get("user-agent")) &&
    !!(await dansLeDelai(currentBilling()).catch(logged("recherche-abonnement", null)));
  const central = isCentralPurchasing(s.user);
  const nav = navigationFor(s.ctx, {
    hasEmployee: false,
    preset: null,
    view: viewOf(s.org),
    centralPurchasing: central,
  });
  const platformConsole = s.org.isTest && s.user.platformAdmin;
  const all = categoriesFor(
    nav.personal,
    nav.modules,
    (slug) => {
      const m = MODULES.find((x) => x.slug === slug);
      return !m || isModuleStarted(m);
    },
    {
      centralPurchasing: central,
      platformConsole,
      purchasingManage: hasPermission(s.ctx, "purchases.manage"),
      maintenance: hasPermission(s.ctx, "maintenance.view"),
      reglages: {
        members: hasPermission(s.ctx, "members.manage"),
        journal: hasPermission(s.ctx, "audit.view"),
        console: platformConsole,
        billing,
      },
    },
  );
  return sansPagesRefusees(s.ctx, all);
}

/** Réglages ouverts à ce compte, pour la recherche (audit 360° C07-001). */
export function settingEntries(s: Awaited<ReturnType<typeof requirePage>>): SettingEntry[] {
  const view = viewOf(s.org);
  return settingsFor(
    (slug) => moduleVisible(slug, view),
    (p) => hasPermission(s.ctx, p),
    {
      console: s.org.isTest && s.user.platformAdmin,
      owner: s.ctx.role === "owner" && s.ctx.establishmentIds === null,
    },
  );
}
