import Link from "next/link";
import { headers } from "next/headers";
import { buttonClass } from "@/components/ui/primitives";
import { AltairWordmark } from "@/components/brand/logo";
import { pageDuSite, storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import { inPhoneBrowser } from "@/lib/pwa/app-files";
import { siteUrl } from "@/lib/site/url";

export const metadata = { title: "Page d'un autre module" };

/**
 * Page d'un autre module demandée dans une application des stores (v0.333) : chaque application reste dans son module
 * (demande du porteur, 11/12/2026). On l'explique et on ramène au module, sans boucle de redirection.
 * Appli HACCP, tour 35 : la page disait d'aller sur le site sans donner le moyen d'y aller. Un bouton ouvre la page demandée
 * dans le navigateur du téléphone ; seulement un chemin d'ALTAIR, jamais une adresse extérieure.
 */
export default async function OutsideApp({ searchParams }: { searchParams: Promise<{ page?: string | string[] }> }) {
  const page = pageDuSite((await searchParams).page);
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
              le site ALTAIR dans le navigateur. Votre mot de passe peut y être redemandé.
            </>
          ) : (
            <>Ouvrez-la depuis le site ALTAIR.</>
          )}
        </p>
        <div className="mx-auto mt-6 flex max-w-xs flex-col gap-2">
          <Link href={app?.startUrl ?? "/"} className={buttonClass("primary")}>
            {app ? `Retour à ${app.shortName}` : "Retour à l'accueil"}
          </Link>
          {page && (
            <a
              href={app ? inPhoneBrowser(`${siteUrl().replace(/\/+$/, "")}${page}`) : page}
              className={buttonClass("secondary")}
              data-ouvrir-site
            >
              {app ? "Ouvrir dans le navigateur" : "Ouvrir la page"}
            </a>
          )}
        </div>
      </div>
    </main>
  );
}
