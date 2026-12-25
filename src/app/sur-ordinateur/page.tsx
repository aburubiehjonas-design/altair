import Link from "next/link";
import { headers } from "next/headers";
import { buttonClass } from "@/components/ui/primitives";
import { siteUrl } from "@/lib/site/url";
import { STORE_APPS, storeAppDesktopOnly, storeAppFromUserAgent } from "@/lib/pwa/store-apps";
import { AltairWordmark } from "@/components/brand/logo";
import { CopyLink } from "./copy-link";

export const metadata = { title: "À faire sur ordinateur" };

/** Nom de la page demandée, du plus précis au plus large. */
const NAMES: [string, string][] = [
  ["/reputation/fiche", "Ma fiche Google"],
  ["/reputation/reponses", "Les réponses aux avis"],
  ["/reputation/anciens-avis", "Les réponses aux anciens avis"],
  ["/reputation/analyse", "L'analyse des avis"],
  ["/reputation/lien", "Le lien et la carte d'avis"],
  ["/reputation/actualites/reglages", "Les réglages des actualités Google"],
  ["/administration/modules/reponses-avis", "Les réponses automatiques"],
  ["/administration/connexions", "Les connexions Google et Meta"],
  ["/instagram/statistiques", "Les statistiques Instagram"],
  ["/instagram/comparer", "La comparaison des comptes Instagram"],
  ["/instagram/profil", "Le profil Instagram"],
  ["/instagram/connexion", "La connexion Instagram"],
  ["/facebook/statistiques", "Les statistiques Facebook"],
  ["/facebook/page", "La page Facebook"],
  ["/facebook/connexion", "La connexion Facebook"],
  ["/marketing-aujourdhui/campagnes", "Les campagnes du groupe"],
  ["/marketing-aujourdhui/publicite", "La publicité"],
  ["/marketing-aujourdhui/rapport", "Le rapport du mois"],
  ["/reseaux-sociaux/statistiques", "Les statistiques des réseaux"],
  ["/reseaux-sociaux/idees", "Les idées de publications"],
  ["/reseaux-sociaux/reglages", "Les réglages des réseaux"],
  ["/marketing", "Les campagnes e-mail"],
  ["/clients", "Le fichier clients"],
  ["/whatsapp", "WhatsApp"],
  ["/xiaohongshu/automatique", "Les réglages automatiques de Xiaohongshu"],
  ["/referencement", "Le référencement"],
  ["/reputation/partout", "La présence sur les sites d'avis"],
  ["/reputation/google", "La connexion Google"],
];

/**
 * Page du module MARKETING gardée pour l'ordinateur (v0.684.0, demande de Jonas du 20/12) : dans l'application, une page
 * longue ou compliquée n'est pas ouverte. On dit où la trouver (son adresse sur le site), sans rien en retirer du site.
 */
export default async function DesktopOnlyPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  const app = storeAppFromUserAgent((await headers()).get("user-agent"));
  const raw = (await searchParams).page;
  const asked = typeof raw === "string" ? raw : "";
  // Seulement une page de la liste « ordinateur » : jamais une adresse arbitraire affichée ou copiée.
  const page = /^\/[\w\-/]*$/.test(asked) && STORE_APPS.some((a) => storeAppDesktopOnly(a, asked)) ? asked : null;
  const name = page ? (NAMES.find(([p]) => page === p || page.startsWith(`${p}/`))?.[1] ?? "Cette page") : "Cette page";
  // Audit applis 23/12 (tour 5) : « Les statistiques Instagram se fait » → accord au pluriel.
  const url = page ? `${siteUrl().replace(/\/+$/, "")}${page}` : null;
  const short = url?.replace(/^https?:\/\//, "") ?? null;
  return (
    <main className="grid min-h-dvh place-items-center bg-canvas px-5 py-10">
      <div className="w-full max-w-sm text-center" data-sur-ordinateur={page ?? ""}>
        <AltairWordmark className="mb-6 justify-center" />
        <h1 className="text-xl font-semibold">
          {name} {/^Les | et la /.test(name) ? "se font" : "se fait"} sur ordinateur
        </h1>
        <p className="mt-2 text-sm text-muted">
          C&apos;est plus simple sur un grand écran.
          {url ? " Ouvrez cette adresse sur votre ordinateur :" : " Ouvrez le site ALTAIR sur votre ordinateur."}
        </p>
        {url && (
          <>
            <p className="mt-4 break-all rounded-xl border border-dashed border-border bg-surface px-3 py-3 text-center text-sm font-semibold">
              {short}
            </p>
            <CopyLink url={url} className={`${buttonClass("primary")} mt-4 w-full`} />
          </>
        )}
        <Link href={app?.startUrl ?? "/"} className={`${buttonClass("secondary")} mt-2 w-full`}>
          {app ? `Retour à ${app.shortName}` : "Retour à l'accueil"}
        </Link>
      </div>
    </main>
  );
}
