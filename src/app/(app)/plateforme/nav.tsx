"use client";
import { offerShown } from "@/lib/billing/switch";
import { deNom } from "@/lib/format/lieu";
import { useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Building2,
  CreditCard,
  Globe,
  Images,
  Lightbulb,
  Megaphone,
  Network,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/components/ui/cn";

type Page = { href: string; label: string };
type Section = {
  key: string;
  label: string;
  icon: LucideIcon;
  hint: string;
  groups: { label?: string; pages: Page[] }[];
};

/**
 * Les huit onglets de l'administration (audit admin AD-17) et leurs pages. Technique est rangé en deux familles
 * (Code et surveillance · Base de données) au lieu de huit pastilles à la suite.
 */
export function adminSections(baseAchats: boolean): Section[] {
  return [
    {
      key: "clients",
      label: "Clients",
      icon: Building2,
      hint: "Restaurants inscrits, comptes à aider, chiffres clés",
      groups: [
        {
          pages: [
            { href: "/plateforme", label: "Clients" },
            { href: "/plateforme/comptes", label: "Comptes" },
            { href: "/plateforme/chiffres", label: "Chiffres clés" },
            { href: "/plateforme/couts", label: "Coûts" },
          ],
        },
      ],
    },
    // Offre payante masquée : ni onglet, ni pages (src/lib/billing/switch.ts).
    ...(offerShown()
      ? [
          {
            key: "abonnements",
            label: "Abonnements",
            icon: CreditCard,
            hint: "Membres abonnés, prélèvements, impayés",
            groups: [
              {
                pages: [
                  { href: "/plateforme/abonnements", label: "Membres" },
                  { href: "/plateforme/abonnements/prelevements", label: "Prélèvements" },
                  { href: "/plateforme/abonnements/impayes", label: "Impayés" },
                  { href: "/plateforme/abonnements/reglages", label: "Réglages" },
                ],
              },
            ],
          },
        ]
      : []),
    {
      key: "demandes",
      label: "Demandes",
      icon: Lightbulb,
      hint: "Idées, modifications et problèmes envoyés par les restaurants",
      groups: [{ pages: [{ href: "/plateforme/demandes", label: "Demandes" }] }],
    },
    {
      key: "groupes",
      label: "Groupes",
      icon: Network,
      hint: "Établissements réunis et leurs gérants",
      groups: [{ pages: [{ href: "/plateforme/groupes", label: "Groupes d'établissements" }] }],
    },
    {
      key: "contenus",
      label: "Contenus partagés",
      icon: Images,
      hint: "Ce qui sert à tous les restaurants",
      groups: [
        {
          pages: [
            { href: "/plateforme/phototheque", label: "Photothèque produits" },
            ...(baseAchats ? [{ href: "/plateforme/achats", label: "Base Achats" }] : []),
          ],
        },
      ],
    },
    {
      key: "site",
      label: "Site",
      icon: Globe,
      hint: "Santé, inscriptions, boîte d'envoi",
      groups: [{ pages: [{ href: "/plateforme/site", label: "Site" }] }],
    },
    {
      key: "notoriete",
      label: "Faire connaître ALTAIR",
      icon: Megaphone,
      hint: "Google, réseaux sociaux et publicité d'ALTAIR",
      groups: [
        {
          pages: [
            { href: "/plateforme/notoriete", label: "Google" },
            { href: "/plateforme/notoriete/reseaux", label: "Réseaux sociaux" },
            { href: "/plateforme/notoriete/google-ads", label: "Google Ads" },
          ],
        },
      ],
    },
    {
      key: "technique",
      label: "Technique",
      icon: Wrench,
      hint: "Code, sécurité, vitesse, base de données",
      groups: [
        {
          label: "Code et surveillance",
          pages: [
            { href: "/plateforme/developpeurs", label: "Développeurs" },
            { href: "/plateforme/journal", label: "Journal" },
            { href: "/plateforme/securite", label: "Sécurité" },
            { href: "/plateforme/vitesse", label: "Vitesse réelle" },
          ],
        },
        {
          label: "Base de données",
          pages: [
            { href: "/plateforme/base-de-donnees", label: "Tables" },
            { href: "/plateforme/base-de-donnees/sources", label: "Sources" },
            { href: "/plateforme/base-de-donnees/qui-a-fait-quoi", label: "Qui a fait quoi" },
            { href: "/plateforme/base-de-donnees/cube", label: "Cube" },
            { href: "/plateforme/base-de-donnees/sante", label: "Santé" },
          ],
        },
      ],
    },
  ];
}

/**
 * Page ouverte : la plus longue adresse qui correspond. Une fiche (/plateforme/<id>) reste sous Clients, une table
 * (/plateforme/base-de-donnees/<table>) sous Tables.
 */
export function activeAdminPage(sections: Section[], path: string): { section: Section; page: Page } {
  let best: { section: Section; page: Page } | null = null;
  for (const section of sections)
    for (const g of section.groups)
      for (const page of g.pages)
        if (
          (path === page.href || path.startsWith(page.href + "/")) &&
          (!best || page.href.length > best.page.href.length)
        )
          best = { section, page };
  return best ?? { section: sections[0]!, page: sections[0]!.groups[0]!.pages[0]! };
}

/** `requests` : demandes à traiter, affichées en pastille sur l'onglet. */
export function AdminNav({ baseAchats, requests }: { baseAchats: boolean; requests: number }) {
  const path = usePathname() ?? "/plateforme";
  const sections = adminSections(baseAchats);
  const { section, page } = activeAdminPage(sections, path);
  // Téléphone : l'onglet ouvert est amené dans la partie visible (C14-006), sans faire bouger la page.
  const header = useRef<HTMLElement>(null);
  useEffect(() => {
    header.current?.querySelectorAll<HTMLElement>("nav").forEach((nav) => {
      const on = nav.querySelector<HTMLElement>('[aria-current="page"]');
      if (on) nav.scrollLeft = on.offsetLeft - nav.offsetLeft - (nav.clientWidth - on.offsetWidth) / 2;
    });
  }, [path]);
  const subPages = section.groups.flatMap((g) => g.pages);
  return (
    <header ref={header} className="mb-5 sm:mb-6" data-admin-nav>
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h1 className="text-xl font-semibold leading-tight tracking-[-0.02em] text-fg sm:text-2xl">
          Administration ALTAIR
        </h1>
        <p className="text-sm text-muted" data-admin-hint>
          {section.hint}
        </p>
      </div>
      {/* Onglets : une ligne qui défile sur téléphone, jamais deux lignes de pastilles. */}
      <nav
        aria-label="Administration ALTAIR"
        className="print:hidden -mx-4 flex gap-1 overflow-x-auto border-b border-border px-4 [scrollbar-width:none] sm:mx-0 sm:px-0"
        data-admin-tabs
      >
        {sections.map((s) => {
          const on = s.key === section.key;
          const Icon = s.icon;
          return (
            <Link
              key={s.key}
              href={s.groups[0]!.pages[0]!.href}
              aria-current={on ? "page" : undefined}
              className={cn(
                "-mb-px inline-flex h-11 shrink-0 items-center gap-2 border-b-2 px-3 text-sm touch-manipulation",
                on
                  ? "border-accent font-semibold text-accent"
                  : "border-transparent font-medium text-muted hover:border-border-strong hover:text-fg",
              )}
            >
              <Icon className="h-4 w-4" aria-hidden />
              {s.label}
              {s.key === "demandes" && requests > 0 && (
                <span className="num grid h-5 min-w-5 place-items-center rounded-full bg-aube px-1 text-xs font-bold text-white">
                  {requests > 99 ? "99+" : requests}
                  <span className="sr-only"> à traiter</span>
                </span>
              )}
            </Link>
          );
        })}
      </nav>
      {subPages.length > 1 && (
        <nav
          aria-label={`Pages ${deNom(section.label)}`}
          className="print:hidden -mx-4 mt-3 flex items-center gap-1.5 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0"
          data-platform-subtabs
        >
          {section.groups.map((g, i) => (
            <span key={g.label ?? i} className="contents">
              {g.label && (
                <span
                  className={cn("shrink-0 text-xs font-medium text-muted", i > 0 && "ml-2 border-l border-border pl-3")}
                >
                  {g.label}
                </span>
              )}
              {g.pages.map((p) => {
                const on = p.href === page.href;
                return (
                  <Link
                    key={p.href}
                    href={p.href}
                    aria-current={on ? "page" : undefined}
                    className={cn(
                      "inline-flex h-9 shrink-0 items-center rounded-full px-3 text-sm touch-manipulation",
                      on
                        ? "bg-accent-soft font-semibold text-accent"
                        : "font-medium text-muted hover:bg-surface-2 hover:text-fg",
                    )}
                  >
                    {p.label}
                  </Link>
                );
              })}
            </span>
          ))}
        </nav>
      )}
    </header>
  );
}
