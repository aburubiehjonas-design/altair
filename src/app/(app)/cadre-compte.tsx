/** Outils du menu et compte connecté (voir `layout.tsx`). */
import Link from "next/link";
import { LogOut } from "lucide-react";
import type { requirePage } from "@/lib/auth/session";
import { ROLE_LABEL } from "@/lib/auth/permissions";
import { CURRENT_RELEASE } from "@/lib/releases";
import type { seenRelease } from "@/lib/services/account/account";
import type { navigationFor } from "@/lib/shell/navigation";
import type { categoriesFor } from "@/lib/shell/categories";
import { SideTools } from "@/components/shell/side-tools";
import { switchOrganizationAction } from "./actions";
import { OrgSwitcher } from "@/components/shell/org-switcher";
import type { organizationSwitchGroups } from "./switch-groups";
import { logoutAction } from "../login/actions";
import { Avatar, photoUrl } from "@/components/shell/avatar";
import { InstalledAppField } from "@/components/shell/installed-app-field";
import { FormPending } from "@/components/ui/form-pending";
import { peutDemander } from "@/lib/ialtair/droits";
import type { storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import { NotificationBell } from "@/components/notifications/bell";
import { AccountMenu } from "@/components/shell/account-menu";
import { IdeaLink } from "@/components/shell/idea-link";
import { HelpTrigger } from "@/components/help/page-help";
import { QuickSearch } from "@/components/shell/quick-search";
import { initiales } from "@/lib/format/initiales";

type Session = Awaited<ReturnType<typeof requirePage>>;
type Navigation = ReturnType<typeof navigationFor>;

/** Haut du menu : la société, puis la recherche, les notifications et les nouveautés. */
export function OutilsDuMenu({
  s,
  nav,
  notes,
  seen,
  switchGroups,
  back,
}: {
  s: Session;
  nav: Navigation;
  /** Notifications non lues. */ notes: number;
  seen: Awaited<ReturnType<typeof seenRelease>>;
  switchGroups: Awaited<ReturnType<typeof organizationSwitchGroups>>;
  /** Page à retrouver après un changement de société. */ back: string;
}) {
  return (
    <SideTools
      search={nav.search}
      unread={notes}
      version={CURRENT_RELEASE.version}
      seenRelease={seen}
      platformAdmin={s.user.platformAdmin}
      before={
        <>
          <OrgSwitcher action={switchOrganizationAction} current={s.org.id} groups={switchGroups} back={back} />
          {s.org.isTest && (
            <p
              className="nav-extra mb-1 ml-1 inline-flex w-fit items-center rounded-full bg-info/15 px-2 py-0.5 text-xs font-semibold text-info"
              title="Société qui exploite ALTAIR : ce n'est pas un restaurant client."
            >
              Compte ALTAIR
            </p>
          )}
        </>
      }
    />
  );
}

// Compte : la pastille seule, en haut à droite (demande du porteur, 05/12/2026) ; elle ouvre le menu du compte (UX-29).
export function CompteEnTete({
  s,
  nav,
  categories,
  storeApp,
  planningOnly,
  notes,
}: {
  s: Session;
  nav: Navigation;
  categories: ReturnType<typeof categoriesFor>;
  storeApp: ReturnType<typeof storeAppFromUserAgent>;
  planningOnly: boolean;
  notes: number;
}) {
  return (
    <div className="flex shrink-0 items-center gap-0.5">
      {/* Recherche discrète (UX-05, accord du porteur 15/12/2026) : loupe + Ctrl K, pages et fiches selon les droits ; rien pour un salarié ni dans une application des stores. */}
      {!storeApp && nav.search && <QuickSearch categories={categories} userId={s.user.id} />}
      <IdeaLink assistant={!planningOnly && !s.tablet && peutDemander(s.ctx)} />
      {!planningOnly && <HelpTrigger variant="icon" />}
      {/* Application Commande des stores : pas de cloche en haut à droite (demande du porteur, 12/12/2026, v0.381). */}
      {/* Compte « Mon planning » seul (audit des applis AP-09) : les notifications le renverraient à son pointage. */}
      {storeApp?.code !== "commande" && !planningOnly && <NotificationBell initial={notes} />}
      <AccountMenu
        initials={initiales(s.user.displayName)}
        photo={photoUrl(s.user.id, s.user.photoAt)}
        name={s.user.displayName}
        role={ROLE_LABEL[s.ctx.role]}
        pagesOpen={!planningOnly}
        logout={
          <form action={logoutAction}>
            <FormPending />
            <InstalledAppField />
            <button
              type="submit"
              role="menuitem"
              data-header-logout
              className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-medium text-danger hover:bg-danger/10"
            >
              <LogOut className="h-4 w-4" aria-hidden />
              Se déconnecter
            </button>
          </form>
        }
      />
    </div>
  );
}

// Bas du menu (tiroir du téléphone) : qui est connecté et « Se déconnecter » en toutes
// lettres, toujours au même endroit dans chaque application (demande du porteur, 12/12/2026). Téléphone et tablette
// seulement (v0.372) : à l'ordinateur, la déconnexion reste en haut à droite.
export function CompteDuTiroir({ s }: { s: Session }) {
  return (
    <div className="flex min-w-0 items-center gap-2 lg:hidden">
      <Link
        href="/profil"
        className="flex min-w-0 flex-1 items-center gap-2 rounded-xl px-1 py-1 hover:bg-surface/70"
        title="Mon compte"
      >
        <Avatar
          initials={initiales(s.user.displayName)}
          photo={photoUrl(s.user.id, s.user.photoAt)}
          className="h-8 w-8 font-display text-xs"
        />
        <span className="nav-label min-w-0">
          <span className="block truncate text-meta font-semibold text-fg">{s.user.displayName}</span>
          <span className="block truncate text-xs text-muted">{ROLE_LABEL[s.ctx.role]}</span>
        </span>
      </Link>
      <form action={logoutAction} className="shrink-0">
        <FormPending />
        <InstalledAppField />
        <button
          type="submit"
          data-drawer-logout
          className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-border bg-surface px-3 text-xs font-semibold text-muted hover:text-fg"
          aria-label="Se déconnecter"
          title="Se déconnecter"
        >
          <LogOut className="h-4 w-4" aria-hidden />
          <span className="nav-label">Se déconnecter</span>
        </button>
      </form>
    </div>
  );
}
