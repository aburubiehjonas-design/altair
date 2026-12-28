"use client";
/** En-tête du site public : le « mega menu » de l'ordinateur et le tiroir du téléphone. */
import { SiteLink as Link } from "@/components/site/link";
import { ArrowRight } from "lucide-react";
import type { SiteModule } from "@/lib/site/catalog";
import { CONTACT, GUIDE_LINKS, PAGES, shownPages } from "@/lib/site/nav-links";
import { SiteIcon } from "./icons";

/** Ce que le menu montre d'un module : le catalogue complet reste sur le serveur (il pesait 40 Ko dans chaque page). */
export type HeaderModule = Pick<SiteModule, "slug" | "name" | "color" | "icon" | "tagline">;

export type MenuId = "ecosysteme" | "solutions";

/** Mega menu (ordinateur). */
export function MegaMenu({
  open,
  hoverOpen,
  modules,
  comingSoon,
}: {
  open: MenuId;
  hoverOpen: (id: MenuId) => void;
  modules: readonly HeaderModule[];
  comingSoon: readonly { name: string }[];
}) {
  return (
    <div
      id={`menu-${open}`}
      data-site-menu
      className="st-menu-in absolute inset-x-0 top-full hidden border-b border-white/10 bg-night xl:block"
      onPointerEnter={(e) => e.pointerType === "mouse" && hoverOpen(open)}
    >
      <div className="st-wrap py-8">
        {open === "ecosysteme" && (
          <div className="grid grid-cols-[1.5fr_1fr] gap-10">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-white/60">Ouverts aux membres</p>
              <ul className="mt-4 grid grid-cols-2 gap-2">
                {modules.map((m) => (
                  <li key={m.slug}>
                    <Link
                      href={`/decouvrir/modules/${m.slug}`}
                      className="st-spot group flex items-start gap-3.5 rounded-2xl p-3.5 hover:bg-white/7"
                    >
                      <span
                        className="grid h-11 w-11 shrink-0 place-items-center rounded-xl text-white"
                        style={{ background: m.color }}
                      >
                        <SiteIcon name={m.icon} className="h-5 w-5" />
                      </span>
                      <span>
                        <span className="block font-display text-body font-semibold text-white">{m.name}</span>
                        <span className="mt-0.5 block text-meta leading-snug text-white/60">{m.tagline}</span>
                      </span>
                    </Link>
                  </li>
                ))}
                <li>
                  <Link
                    href={PAGES.ecosysteme.href}
                    className="flex h-full items-center gap-2 rounded-2xl border border-white/12 p-3.5 text-sm font-semibold text-white hover:bg-white/7"
                  >
                    Voir tout l&apos;écosystème
                    <ArrowRight className="h-4 w-4" aria-hidden />
                  </Link>
                </li>
              </ul>
            </div>
            <div className="self-start rounded-3xl border border-white/10 bg-white/4 p-6">
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-white/60">Bientôt</p>
              <ul className="mt-4 flex flex-wrap gap-2">
                {comingSoon.map((c) => (
                  <li key={c.name} className="rounded-full border border-white/12 px-3 py-1.5 text-meta text-white/75">
                    {c.name}
                  </li>
                ))}
              </ul>
              <p className="mt-5 text-meta leading-relaxed text-white/55">
                ALTAIR est mis à jour chaque semaine. Chaque nouveau module arrive dans le compte des membres, sans rien
                réinstaller.
              </p>
            </div>
          </div>
        )}
        {open === "solutions" && (
          <MenuCards
            items={[...GUIDE_LINKS, PAGES.ialtair, PAGES.metiers, PAGES.groupes, PAGES.conseils, PAGES.pourquoi]}
          />
        )}
      </div>
    </div>
  );
}

/** Tiroir (téléphone, tablette). */
export function Tiroir({
  cramped,
  signupOpen,
  cta,
  modules,
}: {
  cramped: boolean;
  signupOpen: boolean;
  cta: { href: string; label: string };
  modules: readonly HeaderModule[];
}) {
  return (
    <div
      className={`st-menu-in fixed inset-x-0 bottom-0 top-16 overflow-y-auto overscroll-contain bg-night-2 ${cramped ? "" : "xl:hidden"}`}
    >
      <nav aria-label="Menu" className="st-wrap flex flex-col gap-7 py-7">
        <DrawerGroup
          title="Écosystème"
          links={[
            ...modules.map((m) => ({ href: `/decouvrir/modules/${m.slug}`, label: m.name })),
            PAGES.ialtair,
            PAGES.ecosysteme,
          ]}
        />
        <DrawerGroup title="Solutions" links={[...GUIDE_LINKS, PAGES.metiers, PAGES.groupes, PAGES.pourquoi]} />
        <DrawerGroup
          title="En savoir plus"
          links={shownPages([PAGES.demonstration, PAGES.tarifs, PAGES.conseils, PAGES.securite, PAGES.faq, CONTACT])}
        />
        <div className="grid gap-3 pb-10 pt-2">
          <Link href={cta.href} className="st-btn st-btn-red">
            {cta.label}
          </Link>
          {signupOpen && (
            <Link href="/login" className="st-btn border border-white/20 text-white">
              Connexion
            </Link>
          )}
        </div>
      </nav>
    </div>
  );
}

function MenuCards({ items }: { items: readonly { href: string; label: string; hint?: string }[] }) {
  return (
    <ul className="grid grid-cols-3 gap-3">
      {items.map((p) => (
        <li key={p.href}>
          <Link
            href={p.href}
            className="st-spot group block rounded-3xl border border-white/10 bg-white/4 p-6 hover:bg-white/8"
          >
            <span className="flex items-center justify-between font-display text-lg font-semibold text-white">
              {p.label}
              <ArrowRight
                className="h-4 w-4 -translate-x-1 opacity-0 transition-all duration-200 group-hover:translate-x-0 group-hover:opacity-100"
                aria-hidden
              />
            </span>
            <span className="mt-1.5 block text-sm text-white/60">{p.hint}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function DrawerGroup({ title, links }: { title: string; links: readonly { href: string; label: string }[] }) {
  return (
    <div>
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-white/60">{title}</p>
      <ul className="mt-2">
        {links.map((l) => (
          <li key={l.href}>
            <Link
              href={l.href}
              className="flex items-center justify-between border-b border-white/8 py-3.5 font-display text-xl font-semibold text-white"
            >
              {l.label}
              <ArrowRight className="h-4 w-4 text-white/40" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
