import { ClearOfflineCopy } from "@/components/pwa/offline-planning";
import { LogOut } from "lucide-react";
import { buttonClass } from "@/components/ui/primitives";
import { FormPending } from "@/components/ui/form-pending";
import { InstalledAppField } from "@/components/shell/installed-app-field";
import { STORES } from "@/lib/site/stores";
import type { StoreAppDef } from "@/lib/pwa/store-apps";
import { logoutAction } from "@/app/login/actions";

/**
 * « Cette appli n'est pas dans votre accès » (AP2-07 et AP2-09, audit applis v0.705, v0.741). Un compte qui ouvre une
 * application des stores sans le module correspondant voyait « Accès refusé » avec le nom d'un droit (« Il faut l'accès
 * … »), ou, dans PLANNING sans fiche salarié, « aucune fiche salarié » sur chaque onglet. On dit en clair quelle
 * application est la sienne, avec son lien App Store ou Google Play, et on garde la déconnexion pour changer de compte.
 */
export function AppNotIncluded({
  app,
  mine,
  ua,
  account,
  who,
}: {
  app: StoreAppDef;
  /** Applications que ce compte peut utiliser (`storeAppsForAccess`). */
  mine: readonly StoreAppDef[];
  ua: string | null;
  account: { displayName: string; email: string | null } | null;
  /** Personnes qui peuvent ouvrir l'accès, en clair. */
  who: string;
}) {
  const apple = /iPhone|iPad|iPod|Macintosh/.test(ua ?? "");
  const store = STORES.find((s) => s.id === (apple ? "app-store" : "google-play"));
  const others = mine.filter((a) => a.code !== app.code);
  return (
    <div className="w-full max-w-md text-center" data-app-not-included={app.code}>
      {/* Droit retiré : le planning gardé pour la lecture sans réseau quitte aussi le téléphone (appli Planning, tour 39). */}
      {app.code === "planning" && <ClearOfflineCopy />}
      <p className="text-xs font-semibold uppercase tracking-[0.2em] text-muted">{app.storeName}</p>
      <h1 className="mt-2 text-xl font-semibold">Cette appli n&apos;est pas dans votre accès.</h1>
      <p className="mt-2 text-sm text-muted">
        {others.length ? (
          <>
            {others.length === 1 ? "La vôtre : " : "Les vôtres : "}
            <strong className="font-semibold text-fg">{others.map((a) => a.storeName).join(", ")}</strong>. Pour
            utiliser {app.storeName}, demandez à {who}.
          </>
        ) : (
          <>Pour l&apos;utiliser, demandez à {who} de vous ouvrir l&apos;accès.</>
        )}
      </p>
      {others.length > 0 && store?.appUrl && (
        <ul className="mt-5 grid gap-2">
          {others.map((a) => (
            <li key={a.code}>
              <a
                href={store.appUrl!(a.bundleId)}
                data-app-store-link={a.code}
                className={buttonClass("secondary") + " min-h-12 w-full justify-between gap-3"}
              >
                <span className="flex items-center gap-2.5">
                  <span aria-hidden className="h-3.5 w-3.5 rounded-full" style={{ background: a.color }} />
                  {a.storeName}
                </span>
                <span className="text-xs text-muted">Ouvrir sur {store.name}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
      {account && (
        <p className="mt-5 rounded-xl border border-border bg-surface px-4 py-3 text-sm" data-acces-compte>
          Vous êtes connecté avec le compte <strong className="font-semibold">{account.displayName}</strong>
          {account.email && <span className="block truncate text-muted">{account.email}</span>}
        </p>
      )}
      {account && (
        <form action={logoutAction} className="mt-5">
          <FormPending />
          <InstalledAppField />
          <button type="submit" data-acces-deconnexion className={buttonClass("primary") + " w-full min-h-12 gap-2"}>
            <LogOut className="h-4 w-4" aria-hidden />
            Se déconnecter et changer de compte
          </button>
        </form>
      )}
    </div>
  );
}
