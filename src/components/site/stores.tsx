import { Img } from "@/components/ui/img";
import { ArrowUpRight, Smartphone, TabletSmartphone } from "lucide-react";
import { SiteLink as Link } from "@/components/site/link";
import { STORE_APPS } from "@/lib/pwa/store-apps";
import { SITE_HOME } from "@/lib/site/nav";
import {
  STORES,
  STORE_APPS_ANCHOR,
  anyStoreLive,
  storeLive,
  storesSentence,
  type StoreListing,
} from "@/lib/site/stores";

/**
 * Boutiques d'applications (App Store, Google Play) sur le site public, réglées dans `src/lib/site/stores.ts`.
 * Boutique pas encore publiée : « Bientôt sur … », sans lien ni badge officiel. Boutique publiée : le bouton mène à
 * l'encart de l'accueil où chaque application a son lien (5 applications, une fiche chacune sur la boutique).
 */
export function StoreBadges({ tone = "light", className = "" }: { tone?: "light" | "dark"; className?: string }) {
  return (
    <ul
      className={`flex flex-wrap items-center justify-center gap-3 ${className}`}
      aria-label="Applications ALTAIR sur les boutiques"
    >
      {STORES.map((s) => (
        <li key={s.id}>
          <StoreBadge store={s} tone={tone} />
        </li>
      ))}
    </ul>
  );
}

function StoreBadge({ store, tone }: { store: StoreListing; tone: "light" | "dark" }) {
  const live = storeLive(store);
  const href = `${SITE_HOME}#${STORE_APPS_ANCHOR}`;
  if (live && store.badge) {
    return (
      <Link href={href} className="inline-block" data-store={store.id}>
        <Img src={store.badge} alt={`Disponible sur ${store.name}`} height={48} className="h-12 w-auto" />
      </Link>
    );
  }
  const Icon = store.id === "app-store" ? Smartphone : TabletSmartphone;
  const pill = `st-store ${tone === "dark" ? "st-store-dark" : ""}`;
  const body = (
    <>
      <Icon className="h-6 w-6 shrink-0" aria-hidden />
      <span className="text-left leading-tight">
        <span className="block text-xs font-medium opacity-75">{live ? "Disponible sur" : "Bientôt sur"}</span>
        <span className="block font-display text-lead font-bold tracking-[-0.01em]">{store.name}</span>
      </span>
      <span className="st-soon ml-1">{store.devices}</span>
    </>
  );
  if (live)
    return (
      <Link href={href} className={pill} data-store={store.id}>
        {body}
      </Link>
    );
  return (
    <span
      className={pill}
      data-store={store.id}
      data-store-soon
      aria-label={`Bientôt sur ${store.name} (${store.devices})`}
    >
      {body}
    </span>
  );
}

/** Icône de l'application sur les boutiques (copie 144 px de l'icône publiée, `public/brand/apps/store/`). */
export function storeAppIcon(code: string): string {
  return `/brand/apps/store/${code}-144.webp`;
}

/** Encart de la section « Les applications » : les boutiques, puis chaque application avec son lien de téléchargement. */
export function StoreAppsPanel() {
  const live = anyStoreLive();
  const soon = STORES.filter((s) => !storeLive(s));
  return (
    <div
      id={STORE_APPS_ANCHOR}
      className="mx-auto mt-12 max-w-4xl scroll-mt-24 rounded-sheet border border-border bg-surface px-4 py-6 text-center sm:p-10"
      data-reveal
    >
      <p className="st-eyebrow">{live ? "Sur les boutiques" : "Bientôt sur les boutiques"}</p>
      <p className="mt-3 font-display text-[clamp(1.4rem,3vw,2rem)] font-extrabold tracking-[-0.03em]">
        {live
          ? "Téléchargez les applications ALTAIR."
          : "Les applications ALTAIR arrivent sur l'App Store et Google Play."}
      </p>
      <p className="mx-auto mt-3 max-w-2xl text-body leading-relaxed text-muted">
        {STORE_APPS.length} applications, une par métier, en France. {storesSentence()}.
        {soon.length > 0 ? " Chaque module s'installe aussi depuis le navigateur, avec sa propre icône." : ""}
      </p>
      <StoreBadges className="mt-7" />
      <ul className="mt-8 grid gap-2.5 text-left sm:grid-cols-2">
        {STORE_APPS.map((a) => (
          <li
            key={a.code}
            className="grid grid-cols-[2.5rem_1fr] items-center gap-x-3 rounded-2xl border border-border px-4 py-2.5 sm:flex sm:flex-wrap sm:justify-between sm:gap-y-2 sm:py-3 sm:last:odd:col-span-2"
          >
            <span className="contents font-medium sm:inline-flex sm:items-center sm:gap-3">
              <Img
                src={storeAppIcon(a.code)}
                alt=""
                width={40}
                height={40}
                loading="lazy"
                className="row-span-2 h-10 w-10 shrink-0 rounded-btn shadow-pop"
              />
              <span className="pt-1 leading-tight sm:pt-0">ALTAIR {a.shortName}</span>
            </span>
            <span className="col-start-2 flex flex-wrap gap-x-4 gap-y-2 sm:gap-2">
              {STORES.map((s) =>
                s.appUrl ? (
                  <a
                    key={s.id}
                    href={s.appUrl(a.bundleId)}
                    target="_blank"
                    rel="noopener"
                    className="st-link text-sm"
                    aria-label={`ALTAIR ${a.shortName} sur ${s.name} (nouvel onglet)`}
                    data-store-app={`${s.id}:${a.code}`}
                  >
                    {s.name}
                    <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
                  </a>
                ) : (
                  <span key={s.id} className="text-sm text-muted">
                    {s.name} · bientôt
                  </span>
                ),
              )}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
