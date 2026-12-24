import Link from "next/link";
import { headers } from "next/headers";
import { buttonClass } from "@/components/ui/primitives";
import { AltairWordmark } from "@/components/brand/logo";
import { storeAppFromUserAgent } from "@/lib/pwa/store-apps";

export const metadata = { title: "Page d'un autre module" };

/**
 * Page d'un autre module demandée dans une application des stores (v0.333) : chaque application reste dans son module
 * (demande du porteur, 11/12/2026). On l'explique et on ramène au module, sans boucle de redirection.
 */
export default async function OutsideApp() {
  const app = storeAppFromUserAgent((await headers()).get("user-agent"));
  return (
    <main className="grid min-h-dvh place-items-center px-4 text-center">
      <div className="max-w-md">
        <AltairWordmark className="mb-6 justify-center" />
        {app && <p className="mb-2 text-xs font-semibold uppercase tracking-[0.2em] text-muted">{app.storeName}</p>}
        <h1 className="text-xl font-semibold">Cette page appartient à un autre module.</h1>
        <p className="mt-2 text-sm text-muted">
          {app ? (
            <>
              L&apos;application {app.storeName} ne montre que son module. Ouvrez l&apos;application du module voulu, ou
              le site ALTAIR dans le navigateur.
            </>
          ) : (
            <>Ouvrez-la depuis le site ALTAIR.</>
          )}
        </p>
        <Link href={app?.startUrl ?? "/"} className={buttonClass("primary") + " mt-6"}>
          {app ? `Retour à ${app.shortName}` : "Retour à l'accueil"}
        </Link>
      </div>
    </main>
  );
}
