"use client";
import { SiteLink as Link } from "@/components/site/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useChanged } from "@/lib/react/use-changed";
import { ArrowRight, ChevronDown, Menu, X } from "lucide-react";
import { AltairWordmark } from "@/components/brand/logo";
import type { SiteModule } from "@/lib/site/catalog";
import { CONTACT, GUIDE_LINKS, PAGES, SITE_HOME } from "@/lib/site/nav-links";
import { SiteIcon } from "./icons";

/** Ce que le menu montre d'un module : le catalogue complet reste sur le serveur (il pesait 40 Ko dans chaque page). */
export type HeaderModule = Pick<SiteModule, "slug" | "name" | "color" | "icon" | "tagline">;

type MenuId = "ecosysteme" | "solutions";
const MENUS: { id: MenuId; label: string }[] = [
  { id: "ecosysteme", label: "Écosystème" },
  { id: "solutions", label: "Solutions" },
];

/**
 * En-tête du site public : barre de verre fixe et « mega menu » de l'écosystème. Clavier : Échap referme, les panneaux
 * sont de vrais liens. Téléphone et tablette : tiroir plein écran. `signupOpen` vient du serveur (inscription ouverte ou non).
 */
export function SiteHeader({
  signupOpen,
  modules: MODULES,
  comingSoon: COMING_SOON,
}: {
  signupOpen: boolean;
  modules: readonly HeaderModule[];
  comingSoon: readonly { name: string }[];
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState<MenuId | null>(null);
  const [drawer, setDrawer] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Menu trop large pour la place restante (texte agrandi, page traduite, autre police) : le bouton ☰ prend le relais,
  // au lieu de laisser les liens passer sous « Connexion ».
  const navRef = useRef<HTMLElement>(null);
  const [cramped, setCramped] = useState(false);

  // Changement de page : menus refermés.
  if (useChanged(pathname)) {
    setOpen(null);
    setDrawer(false);
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        // Le focus était dans le menu : il revient sur le bouton qui l'a ouvert, pas en haut de la page.
        const panel = document.activeElement?.closest("[data-site-menu]");
        if (panel) document.querySelector<HTMLElement>(`[aria-controls="${panel.id}"]`)?.focus();
        setOpen(null);
        setDrawer(false);
      }
    };
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll);
    };
  }, []);
  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const measure = () => {
      // Largeur nulle : barre masquée par la taille d'écran, le bouton ☰ est déjà là.
      if (nav.clientWidth === 0) return;
      const tooWide = nav.scrollWidth > nav.clientWidth + 1;
      setCramped(tooWide);
      if (tooWide) setOpen(null);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(nav);
    for (const item of nav.children) observer.observe(item);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    document.body.style.overflow = drawer ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [drawer]);

  const hoverOpen = (id: MenuId) => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    setOpen(id);
  };
  // Au survol seulement avec une souris : un doigt envoie aussi un « survol » juste avant l'appui, qui refermait le menu.
  const pointer = useRef<string | null>(null);
  const press = (id: MenuId) => {
    const byMouse = pointer.current === "mouse";
    pointer.current = null;
    // Souris : le survol a déjà ouvert le menu, le clic le garde ouvert. Clavier et doigt : ouvrir ou refermer.
    setOpen(!byMouse && open === id ? null : id);
  };
  const hoverClose = () => {
    closeTimer.current = setTimeout(() => setOpen(null), 160);
  };
  const cta = signupOpen ? { href: "/inscription", label: "Inscription" } : { href: "/login", label: "Connexion" };
  const solid = scrolled || open !== null || drawer;

  return (
    <header
      className="st-head ink fixed inset-x-0 top-0 z-50"
      onPointerLeave={(e) => e.pointerType === "mouse" && hoverClose()}
      onBlur={(e) => {
        // Au clavier, sortir de l'en-tête referme le menu (il restait ouvert par-dessus la page).
        // Même règle pour le tiroir du téléphone : le focus partait sur la page cachée dessous.
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) {
          setOpen(null);
          setDrawer(false);
        }
      }}
    >
      {/* Le flou est porté par un calque à part : posé sur l'en-tête, il enfermerait le tiroir « fixed » dans ses 64 px. */}
      <div
        aria-hidden
        className={`pointer-events-none absolute inset-0 border-b transition-[background-color,box-shadow,border-color,opacity] duration-300 ${drawer ? "border-white/10 bg-night" : solid ? "border-white/10 bg-night/85 shadow-[0_10px_40px_-20px_rgb(0_0_0/0.7)] backdrop-blur-xl" : "border-transparent"}`}
      />
      <div className="st-wrap relative flex h-16 items-center gap-4">
        <Link href={SITE_HOME} aria-label="ALTAIR, accueil du site" className="flex min-h-11 shrink-0 items-center">
          <AltairWordmark />
        </Link>
        {/* La barre reste mesurable quand elle est trop large : masquée (`invisible`), jamais retirée. */}
        <nav
          ref={navRef}
          aria-label="Navigation principale"
          className={`ml-2 hidden min-w-0 flex-1 items-center gap-0 overflow-x-clip whitespace-nowrap xl:flex ${cramped ? "invisible" : ""}`}
        >
          {MENUS.map((m) => (
            <button
              key={m.id}
              type="button"
              aria-expanded={open === m.id}
              aria-controls={open === m.id ? `menu-${m.id}` : undefined}
              onPointerEnter={(e) => e.pointerType === "mouse" && hoverOpen(m.id)}
              onPointerDown={(e) => {
                pointer.current = e.pointerType;
              }}
              onClick={() => press(m.id)}
              className={`inline-flex h-10 shrink-0 items-center gap-1 rounded-full px-2.5 text-sm font-medium transition-colors ${open === m.id ? "bg-white/10 text-white" : "text-white/80 hover:bg-white/8 hover:text-white"}`}
            >
              {m.label}
              <ChevronDown
                className={`h-3.5 w-3.5 transition-transform duration-200 ${open === m.id ? "rotate-180" : ""}`}
                aria-hidden
              />
            </button>
          ))}
          {/* « FAQ » n'est plus dans la barre (v0.512) : avec elle, le menu tenait à 22 px de « Connexion » et le passait dessous
              selon le rendu des polices. Elle reste dans le tiroir et le pied de page. */}
          {[PAGES.demonstration, PAGES.tarifs, PAGES.pourquoi].map((p) => (
            <Link
              key={p.href}
              href={p.href}
              onPointerEnter={(e) => e.pointerType === "mouse" && hoverClose()}
              aria-current={pathname === p.href ? "page" : undefined}
              className="inline-flex h-10 shrink-0 items-center rounded-full px-2.5 text-sm font-medium text-white/80 transition-colors hover:bg-white/8 hover:text-white aria-[current=page]:text-white"
            >
              {p.label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {signupOpen && (
            <Link
              href="/login"
              className="hidden h-10 items-center rounded-full px-3 text-sm font-semibold text-white/85 hover:bg-white/8 hover:text-white sm:inline-flex"
            >
              Connexion
            </Link>
          )}
          {/* Visible aussi au téléphone : une page de module laissait jusqu'à dix écrans sans bouton d'inscription (C09-178). */}
          <span className="st-head-cta">
            <Link href={cta.href} className="st-btn st-btn-sm st-btn-red">
              {cta.label}
            </Link>
          </span>
          <button
            type="button"
            aria-label={drawer ? "Fermer le menu" : "Ouvrir le menu"}
            aria-expanded={drawer}
            onClick={() => setDrawer(!drawer)}
            className={`grid h-11 w-11 place-items-center rounded-full text-white hover:bg-white/10 ${cramped ? "" : "xl:hidden"}`}
          >
            {drawer ? <X className="h-5 w-5" aria-hidden /> : <Menu className="h-5 w-5" aria-hidden />}
          </button>
        </div>
      </div>

      {/* Mega menu (ordinateur) */}
      {open && (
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
                    {MODULES.map((m) => (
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
                    {COMING_SOON.map((c) => (
                      <li
                        key={c.name}
                        className="rounded-full border border-white/12 px-3 py-1.5 text-meta text-white/75"
                      >
                        {c.name}
                      </li>
                    ))}
                  </ul>
                  <p className="mt-5 text-meta leading-relaxed text-white/55">
                    ALTAIR est mis à jour chaque semaine. Chaque nouveau module arrive dans le compte des membres, sans
                    rien réinstaller.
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
      )}

      {/* Tiroir (téléphone, tablette) */}
      {drawer && (
        <div
          className={`st-menu-in fixed inset-x-0 bottom-0 top-16 overflow-y-auto overscroll-contain bg-night-2 ${cramped ? "" : "xl:hidden"}`}
        >
          <nav aria-label="Menu" className="st-wrap flex flex-col gap-7 py-7">
            <DrawerGroup
              title="Écosystème"
              links={[
                ...MODULES.map((m) => ({ href: `/decouvrir/modules/${m.slug}`, label: m.name })),
                PAGES.ialtair,
                PAGES.ecosysteme,
              ]}
            />
            <DrawerGroup title="Solutions" links={[...GUIDE_LINKS, PAGES.metiers, PAGES.groupes, PAGES.pourquoi]} />
            <DrawerGroup
              title="En savoir plus"
              links={[PAGES.demonstration, PAGES.tarifs, PAGES.conseils, PAGES.securite, PAGES.faq, CONTACT]}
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
      )}
    </header>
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
