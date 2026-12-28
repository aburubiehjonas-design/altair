import { SiteLink as Link } from "@/components/site/link";
import { AltairWordmark } from "@/components/brand/logo";
import { ALTAIR_COPYRIGHT, ALTAIR_ORIGIN } from "@/components/brand/origin";
import { StoreBadges } from "@/components/site/stores";
import { frNode } from "@/lib/site/typo";
import { CONTACT, GUIDE_LINKS, MODULE_LINKS, PAGES, SITE_HOME } from "@/lib/site/nav";
import { shownPages } from "@/lib/site/nav-links";

/** Pied de page du site public : plan complet, mentions de marque (© 2021, origine) (jamais le numéro de version). */
export function SiteFooter({
  signupOpen,
  socials = [],
}: {
  signupOpen: boolean;
  /** Comptes d'ALTAIR sur les réseaux (Admin ALTAIR › Faire connaître ALTAIR), absents tant qu'aucun n'est saisi. */
  socials?: { key: string; label: string; url: string }[];
}) {
  const cols: { title: string; links: { href: string; label: string }[] }[] = [
    { title: "Écosystème", links: [...MODULE_LINKS, PAGES.ialtair, PAGES.ecosysteme] },
    {
      title: "Solutions",
      links: [...GUIDE_LINKS, PAGES.metiers, PAGES.groupes, PAGES.demonstration, PAGES.conseils],
    },
    {
      title: "ALTAIR",
      links: [
        ...shownPages([PAGES.tarifs]),
        PAGES.pourquoi,
        PAGES.securite,
        PAGES.faq,
        CONTACT,
        { href: "/login", label: "Connexion" },
        ...(signupOpen ? [{ href: "/inscription", label: "Inscription" }] : []),
        { href: "/mentions-legales", label: "Mentions légales" },
        { href: "/cgu", label: "Conditions d'utilisation" },
        { href: "/confidentialite", label: "Confidentialité" },
        { href: "/sous-traitance", label: "Sous-traitance des données" },
      ],
    },
  ];
  return (
    <footer className="ink st-night border-t border-white/10">
      <div className="st-wrap grid gap-12 py-16 lg:grid-cols-[1.2fr_2fr]">
        <div>
          <Link href={SITE_HOME} aria-label="ALTAIR, accueil du site" className="inline-flex min-h-11 items-center">
            <AltairWordmark />
          </Link>
          <p className="mt-5 max-w-xs font-display text-xl font-semibold leading-snug text-white">
            Un seul écosystème. Une seule interface. Zéro papier.
          </p>
          <p className="mt-4 max-w-sm text-sm leading-relaxed text-white/60" data-brand-origin>
            {ALTAIR_ORIGIN}
          </p>
          <StoreBadges tone="dark" className="mt-6 !justify-start" />
          {socials.length > 0 && (
            <ul aria-label="ALTAIR sur les réseaux" className="mt-6 flex flex-wrap gap-2">
              {socials.map((n) => (
                <li key={n.key}>
                  <a
                    href={n.url}
                    rel="me noopener"
                    target="_blank"
                    className="inline-flex min-h-11 items-center rounded-full border border-white/20 px-4 text-sm font-semibold text-white/85 hover:border-white/50 hover:text-white"
                  >
                    {n.label}
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
        <nav aria-label="Pied de page" className="grid grid-cols-2 gap-8 sm:grid-cols-3">
          {cols.map((c, i) => (
            // Téléphone : la troisième colonne passe seule à la ligne, ses liens se rangent alors sur deux colonnes.
            <div key={c.title} className={i === 2 ? "col-span-2 sm:col-span-1" : undefined}>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-white/60">{c.title}</p>
              <ul
                className={
                  i === 2 ? "mt-3 grid grid-cols-2 gap-x-8 gap-y-0.5 sm:block sm:space-y-0.5" : "mt-3 space-y-0.5"
                }
              >
                {c.links.map((l) => (
                  <li key={l.href}>
                    <Link
                      href={l.href}
                      className="inline-flex min-h-9 items-center py-1.5 pointer-coarse:min-h-11 text-sm text-white/75 hover:text-white"
                    >
                      {frNode(l.label)}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      </div>
      <div className="border-t border-white/10">
        <p className="st-wrap py-5 text-xs text-white/60">{ALTAIR_COPYRIGHT}</p>
      </div>
    </footer>
  );
}
