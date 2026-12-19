import { headers } from "next/headers";
import { Download } from "lucide-react";
import { storeAppFromUserAgent, storeAppOutdated } from "@/lib/pwa/store-apps";
import { STORES } from "@/lib/site/stores";

/**
 * « Mettez à jour l'application » (AP-07, audit applis v0.571, v0.592) : une application des stores plus ancienne que
 * `minAppVersion` (store-apps.json) affiche un lien vers sa fiche App Store ou Google Play. Rien tant que la version
 * minimale n'est pas réglée, rien dans un navigateur.
 */
export async function StoreAppUpdate() {
  const ua = (await headers()).get("user-agent");
  const app = storeAppFromUserAgent(ua);
  if (!app || !storeAppOutdated(ua)) return null;
  const apple = /iPhone|iPad|iPod|Macintosh/.test(ua ?? "");
  const store = STORES.find((s) => s.id === (apple ? "app-store" : "google-play"));
  const href = store?.appUrl?.(app.bundleId) ?? null;
  return (
    <div
      role="status"
      data-app-update
      className="print:hidden mb-4 flex items-center gap-3 rounded-xl border border-accent/30 bg-accent-soft px-4 py-3 text-sm"
    >
      <Download className="h-4 w-4 shrink-0 text-accent" aria-hidden />
      <p className="flex-1">
        <span className="font-semibold">Nouvelle version de {app.storeName}.</span> Mettez-la à jour pour garder toutes
        les fonctions.
      </p>
      {href && (
        <a
          href={href}
          className="inline-flex h-10 shrink-0 items-center rounded-xl bg-accent px-4 text-sm font-semibold text-white hover:bg-accent-strong"
        >
          Mettre à jour
        </a>
      )}
    </div>
  );
}
