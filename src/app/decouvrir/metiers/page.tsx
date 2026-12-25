import type { Metadata } from "next";
import { sitePageMeta } from "@/lib/site/social";
import { RoleExplorer } from "@/components/site/explorers";
import { roleModules } from "@/lib/site/explorer-data";
import { AdaptiveShot, Captured, FinalCta, PageHero, Phone } from "@/components/site/parts";
import { ROLES } from "@/lib/site/catalog";
import { siteSignupOpen } from "@/lib/site/signup";

export const metadata: Metadata = sitePageMeta({
  title: "ALTAIR pour chaque métier de la restauration",
  description:
    "Patron, gérant, directeur d'exploitation, chef de cuisine, serveur, plongeur, comptable, franchisé : ce qu'ALTAIR change dans la journée de chaque métier.",
  path: "/decouvrir/metiers",
});

/** Un écran réel par métier, sous sa fiche. */
const ecrans = Object.fromEntries(
  ROLES.map((r) => [
    r.id,
    <div key={r.id}>
      {r.shot.src.endsWith("-m.webp") ? (
        <Phone shot={r.shot} className="mx-auto w-[68%] max-w-[280px]" sizes="280px" />
      ) : (
        <AdaptiveShot shot={r.shot} />
      )}
      <Captured />
    </div>,
  ]),
);

export default async function RolesPage() {
  const signupOpen = await siteSignupOpen();
  return (
    <>
      <PageHero
        eyebrow="Solutions par métier"
        title={
          <>
            Un outil pour le patron. <span className="st-grad">Et pour le plongeur.</span>
          </>
        }
        lead="ALTAIR n'est pas réservé à la direction. Chacun y trouve ce qui le concerne, et seulement cela."
      />
      <section className="st-wrap py-20 sm:py-28">
        <RoleExplorer modules={roleModules()} ecrans={ecrans} />
      </section>
      {/* Version lisible sans script et par les moteurs de recherche : tous les métiers, en clair. Elle répète le choix
          par métier juste au-dessus : montrée seulement si le script est coupé. */}
      <section className="st-metiers-liste border-t border-border bg-bg py-20 sm:py-28" aria-label="Tous les métiers">
        <div className="st-wrap grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {ROLES.map((r, i) => (
            <article
              key={r.id}
              className="st-card p-6"
              data-reveal
              style={{ "--d": `${(i % 4) * 70}ms` } as React.CSSProperties}
            >
              <h2 className="font-display text-lg font-bold tracking-[-0.02em]">{r.label}</h2>
              <p className="mt-2 text-sm font-medium text-accent">{r.headline}</p>
              <ul className="mt-3 space-y-1.5 text-meta leading-relaxed text-muted">
                {r.day.map((d, k) => (
                  <li key={k}>{d.text}</li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      </section>
      <FinalCta signupOpen={signupOpen} />
    </>
  );
}
