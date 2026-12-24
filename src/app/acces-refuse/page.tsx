import Link from "next/link";
import { headers } from "next/headers";
import { LogOut } from "lucide-react";
import { buttonClass } from "@/components/ui/primitives";
import { currentSession } from "@/lib/auth/session";
import { PLANNING_APP } from "@/lib/team/planning-only";
import { permissionLabel } from "@/lib/auth/permission-catalog";
import { PERMISSIONS, hasPermission } from "@/lib/auth/permissions";
import { accessAdmins } from "@/lib/services/account/members";
import { storeAppFromUserAgent, storeAppsForAccess } from "@/lib/pwa/store-apps";
import { myEmployee } from "@/lib/services/team/employee-space";
import { AppNotIncluded } from "@/components/shell/app-not-included";
import { InstalledAppField } from "@/components/shell/installed-app-field";
import { AltairWordmark } from "@/components/brand/logo";
import { logoutAction } from "../login/actions";
import { logged } from "@/lib/fallback";

export const metadata = { title: "Accès refusé" };

/**
 * « Accès refusé » en langage simple (UX-001) : le droit manquant en clair et les personnes qui peuvent l'accorder.
 * v0.376 (demande du porteur, 12/12/2026) : on n'enferme jamais personne. Le compte connecté est nommé et « Se déconnecter »
 * ramène à la connexion (dans une application des stores, celle du module) pour entrer avec le bon compte. Dans une
 * application des stores, « Retour à l'accueil » rouvrait la page de départ du module, donc ce même écran : il est remplacé
 * par la déconnexion (et « Mon planning » pour un salarié qui a son propre planning).
 */
export default async function Forbidden({ searchParams }: { searchParams: Promise<{ permission?: string }> }) {
  const { permission } = await searchParams;
  const known = permission && (PERMISSIONS as readonly string[]).includes(permission) ? permission : null;
  const s = await currentSession().catch(logged("acces-refuse", null));
  const admins = s?.ctx ? await accessAdmins(s.ctx).catch(logged("acces-refuse", [])) : [];
  const who = admins.length ? admins.join(", ") : "un administrateur de votre organisation";
  const ua = (await headers()).get("user-agent");
  const storeApp = storeAppFromUserAgent(ua);
  const ownPlanning = !!s?.ctx && !s.tablet && hasPermission(s.ctx, "self.view");
  // AP2-09 (v0.741) : dans une application des stores qui ne fait pas partie de l'accès du compte, on dit laquelle est la
  // sienne (avec son lien) au lieu du nom d'un droit.
  if (storeApp && s?.ctx && !s.tablet) {
    const ctx = s.ctx;
    const employee = ownPlanning ? !!(await myEmployee(ctx).catch(logged("acces-refuse", null))) : false;
    const mine = storeAppsForAccess((p) => hasPermission(ctx, p), employee);
    if (!mine.some((a) => a.code === storeApp.code)) {
      return (
        <main className="grid min-h-dvh place-items-center px-4 pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)]">
          <AppNotIncluded app={storeApp} mine={mine} ua={ua} account={s.user} who={who} />
        </main>
      );
    }
  }
  return (
    <main className="grid min-h-dvh place-items-center px-4 pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)] text-center">
      <div className="w-full min-w-0 max-w-md">
        <AltairWordmark className="mb-6 justify-center" />
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-danger">Accès refusé</p>
        <h1 className="mt-2 text-xl font-semibold">Cette page n&apos;est pas ouverte à votre compte.</h1>
        {known && <p className="mt-2 text-sm text-muted">Il faut l&apos;accès « {permissionLabel(known)} ».</p>}
        <p className="mt-2 text-sm text-muted">Pour l&apos;obtenir, demandez à {who}.</p>
        {s && !s.tablet && (
          <p className="mt-4 rounded-xl border border-border bg-surface px-4 py-3 text-sm" data-acces-compte>
            Vous êtes connecté avec le compte <strong className="font-semibold">{s.user.displayName}</strong>
            {s.user.email && <span className="block truncate text-muted">{s.user.email}</span>}
          </p>
        )}
        <div className="mt-6 flex flex-col items-stretch gap-3 sm:flex-row sm:justify-center">
          {s && !s.tablet && (
            <form action={logoutAction}>
              <InstalledAppField />
              <button
                type="submit"
                data-acces-deconnexion
                className={buttonClass("primary") + " w-full min-h-12 gap-2 sm:w-auto"}
              >
                <LogOut className="h-4 w-4" aria-hidden />
                Se déconnecter et changer de compte
              </button>
            </form>
          )}
          {ownPlanning && (!storeApp || storeApp.code === "planning") && (
            <Link href={PLANNING_APP} className={buttonClass("secondary") + " min-h-12"}>
              Voir mon planning
            </Link>
          )}
          {/* Dans une application des stores que ce compte peut ouvrir (vérifié plus haut), une page isolée refusée ne doit pas
              laisser pour seule sortie la déconnexion : l'iPhone n'a pas de bouton retour. */}
          {storeApp && storeApp.code !== "planning" && s && !s.tablet && (
            <Link
              href={storeApp.startUrl}
              prefetch={false}
              className={buttonClass("secondary") + " min-h-12"}
              data-acces-retour
            >
              Retour à {storeApp.shortName}
            </Link>
          )}
          {(!storeApp || s?.tablet) && (
            <Link href="/" className={buttonClass("secondary") + " min-h-12"}>
              Retour à l&apos;accueil
            </Link>
          )}
        </div>
      </div>
    </main>
  );
}
