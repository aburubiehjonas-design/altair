"use client";
import { offerShown } from "@/lib/billing/switch";
import { SiteLink as Link } from "@/components/site/link";
import { usePathname } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useChanged } from "@/lib/react/use-changed";
import { ChevronDown, Menu, X } from "lucide-react";
import { AltairWordmark } from "@/components/brand/logo";
import { PAGES, SITE_HOME } from "@/lib/site/nav-links";
import { MegaMenu, Tiroir, type HeaderModule, type MenuId } from "./header-panneaux";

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
      // C12-313 : tablette tournée ou fenêtre élargie, tiroir ouvert. L'écran large n'a ni tiroir ni bouton ☰ : la page
      // restait bloquée, sans rien pour la libérer.
      else setDrawer(false);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(nav);
    for (const item of nav.children) observer.observe(item);
    return () => observer.disconnect();
  }, []);
  // Avant l'affichage, comme le tiroir : la page défile dès qu'il est retiré (un essai la trouvait parfois encore bloquée).
  useLayoutEffect(() => {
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
      onClick={(e) => {
        // C12-314 : le lien de la page déjà ouverte ne change pas d'adresse, le menu restait devant elle.
        const link = (e.target as Element).closest("a");
        if (link && link.pathname === window.location.pathname) {
          setOpen(null);
          setDrawer(false);
        }
      }}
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
          {[PAGES.demonstration, offerShown() ? PAGES.tarifs : PAGES.securite, PAGES.pourquoi].map((p) => (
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

      {open && <MegaMenu open={open} hoverOpen={hoverOpen} modules={MODULES} comingSoon={COMING_SOON} />}
      {drawer && <Tiroir cramped={cramped} signupOpen={signupOpen} cta={cta} modules={MODULES} />}
    </header>
  );
}
