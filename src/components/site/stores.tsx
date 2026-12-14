import { Smartphone, TabletSmartphone } from "lucide-react";
import { STORE_APPS } from "@/lib/pwa/store-apps";
import { STORES, anyStoreLive, type StoreListing } from "@/lib/site/stores";

/**
 * Boutiques d'applications (App Store, Google Play) sur le site public.
 * Tant qu'une boutique n'a pas d'adresse dans `src/lib/site/stores.ts`, elle s'affiche « Bientôt », sans lien
 * et sans badge officiel (réservé aux applications disponibles). Une adresse renseignée rend tout cliquable.
 */
export function StoreBadges({ tone = "light", className = "" }: { tone?: "light" | "dark"; className?: string }) {
  return (
    <ul className={`flex flex-wrap items-center justify-center gap-3 ${className}`} aria-label="Applications ALTAIR sur les boutiques">
      {STORES.map((s) => <li key={s.id}><StoreBadge store={s} tone={tone} /></li>)}
    </ul>
  );
}

function StoreBadge({ store, tone }: { store: StoreListing; tone: "light" | "dark" }) {
  const Icon = store.id === "app-store" ? Smartphone : TabletSmartphone;
  const pill = `st-store ${tone === "dark" ? "st-store-dark" : ""}`;
  if (store.url && store.badge) {
    return (
      <a href={store.url} target="_blank" rel="noopener" className="inline-block" data-store={store.id}>
        <img src={store.badge} alt={`Télécharger sur ${store.name}`} height={48} className="h-12 w-auto" />
      </a>
    );
  }
  const body = (
    <>
      <Icon className="h-6 w-6 shrink-0" aria-hidden />
      <span className="text-left leading-tight">
        <span className="block text-[11px] font-medium opacity-75">{store.url ? "Télécharger sur" : "Bientôt sur"}</span>
        <span className="block font-display text-[17px] font-bold tracking-[-0.01em]">{store.name}</span>
      </span>
      {!store.url && <span className="st-soon ml-1">{store.devices}</span>}
    </>
  );
  if (store.url) return <a href={store.url} target="_blank" rel="noopener" className={pill} data-store={store.id}>{body}</a>;
  return <span className={pill} data-store={store.id} data-store-soon aria-label={`Bientôt sur ${store.name} (${store.devices})`}>{body}</span>;
}

/** Bloc complet pour la section « Les applications » : les boutiques, les applications concernées et ce qu'on peut faire en attendant. */
export function StoreAppsPanel() {
  const live = anyStoreLive();
  return (
    <div className="mx-auto mt-12 max-w-4xl rounded-[28px] border border-border bg-surface p-6 text-center sm:p-10" data-reveal>
      <p className="st-eyebrow">{live ? "Sur les boutiques" : "Bientôt sur les boutiques"}</p>
      <p className="mt-3 font-display text-[clamp(1.4rem,3vw,2rem)] font-extrabold tracking-[-0.03em]">
        {live ? "Téléchargez les applications ALTAIR." : "Les applications ALTAIR arrivent sur l'App Store et Google Play."}
      </p>
      <p className="mx-auto mt-3 max-w-2xl text-[15px] leading-relaxed text-muted">
        {STORE_APPS.length} applications gratuites, une par métier, pour iPhone, iPad et Android, en France.
        {live ? "" : " En attendant, chaque module s'installe déjà depuis le navigateur, avec sa propre icône."}
      </p>
      <StoreBadges className="mt-7" />
      <ul className="mt-7 flex flex-wrap justify-center gap-2">
        {STORE_APPS.map((a) => (
          <li key={a.code} className="inline-flex items-center gap-2 rounded-full border border-border px-3 py-1.5 text-sm font-medium">
            <span aria-hidden className="h-2 w-2 rounded-full" style={{ background: a.color }} />ALTAIR {a.shortName}
          </li>
        ))}
      </ul>
    </div>
  );
}
