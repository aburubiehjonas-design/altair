"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, LayoutDashboard } from "lucide-react";
import { categoryOfPath, type NavCategory } from "@/lib/shell/categories";
import { NavIcon, toneStyle } from "./sidebar";

/**
 * Catégories en haut de l'écran (design v4) : un clic ouvre la première page de la catégorie, dont les pages
 * s'affichent dans la colonne de gauche. « Accueil » vient en premier (UX-04, audit UX v0.462).
 * Téléphone et tablette en portrait (UX-03) : plus de bande qui défile avec des noms coupés ; un bouton
 * « Module en cours ▾ » ouvre la liste des modules, une ligne de 56 px par module.
 * Audit Réglages RG-02 (16/12/2026) : sous 1 280 px (tablette, petit portable) la bande ne tient pas et les dernières
 * catégories (Réglages) glissaient sous le choix du restaurant ; le bouton « Module ▾ » prend le relais jusqu'à 1 280 px.
 */
export function CategoryBar({ categories }: { categories: readonly NavCategory[] }) {
  const path = usePathname();
  const home = path === "/";
  const active = home ? null : categoryOfPath(path, categories);
  // Ouvert pour une page donnée : changer de page le referme sans effet ni état en double.
  const [openAt, setOpenAt] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const open = openAt === path;
  const setOpen = (v: boolean | ((o: boolean) => boolean)) =>
    setOpenAt((typeof v === "function" ? v(open) : v) ? path : null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) setOpenAt(null);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);
  if (categories.length < 2) return null;
  const current = categories.find((c) => c.code === active) ?? null;
  // Huit catégories (Administratif, v0.797) : sans pictogramme et plus serrées entre 1 280 et 1 500 px, pour que Réglages reste visible.
  const dense = categories.length >= 7;
  const iconBox = dense ? "hidden h-5 w-5 place-items-center min-[1500px]:grid" : "grid h-5 w-5 place-items-center";
  const pill = (on: boolean) =>
    // Audit design D-05 (v0.753) : l'onglet ouvert porte le marine de la marque (texte et trait de 2 px dessous).
    `relative flex h-9 shrink-0 items-center gap-1.5 rounded-lg ${dense ? "px-2.5" : "px-3"} text-sm ${on ? "bg-surface font-semibold text-accent ring-1 ring-border after:absolute after:inset-x-3 after:-bottom-px after:h-0.5 after:rounded-full after:bg-accent" : "font-medium text-muted hover:bg-surface/70 hover:text-fg"}`;
  return (
    <>
      <nav
        aria-label="Catégories"
        className="hidden min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none] xl:flex"
      >
        <Link
          prefetch={false}
          href="/"
          aria-current={home ? "page" : undefined}
          data-category="accueil"
          className={pill(home)}
        >
          <span className={`${iconBox} ${home ? "text-fg" : "text-muted"}`}>
            <LayoutDashboard className="h-3.5 w-3.5" aria-hidden />
          </span>
          Accueil
        </Link>
        {categories.map((c) => {
          const on = c.code === active;
          return (
            <Link
              prefetch={false}
              key={c.code}
              href={c.href}
              aria-current={on ? "page" : undefined}
              style={toneStyle(c.code)}
              data-category={c.code}
              className={pill(on)}
            >
              <span className={`${iconBox} text-[var(--tone)]`}>
                <NavIcon name={c.icon} className="h-3.5 w-3.5" />
              </span>
              {c.label}
            </Link>
          );
        })}
      </nav>
      <div ref={box} className="relative min-w-0 xl:hidden" data-module-switcher>
        <button
          type="button"
          aria-expanded={open}
          aria-haspopup="true"
          onClick={() => setOpen((v) => !v)}
          style={current ? toneStyle(current.code) : undefined}
          className="flex h-11 min-w-0 max-w-full items-center gap-2 rounded-lg bg-surface pl-2 pr-3 max-[359px]:gap-1 max-[359px]:px-2 text-body font-semibold text-fg ring-1 ring-border"
        >
          <span
            // Téléphone de 320 px : le nom du module (« M. ») passe avant son pictogramme.
            className={`grid h-7 w-7 shrink-0 place-items-center rounded-full max-[359px]:hidden ${current ? "bg-[var(--tone-soft)] text-[var(--tone)]" : "bg-surface-2 text-fg"}`}
          >
            {current ? (
              <NavIcon name={current.icon} className="h-4 w-4" />
            ) : (
              <LayoutDashboard className="h-4 w-4" aria-hidden />
            )}
          </span>
          <span className="truncate">{current?.label ?? "Accueil"}</span>
          <ChevronDown
            className={`h-4 w-4 shrink-0 text-muted transition-transform ${open ? "rotate-180" : ""}`}
            aria-hidden
          />
        </button>
        {open && (
          <nav
            aria-label="Changer de module"
            className="fixed inset-x-3 top-[calc(4rem+var(--encoche-haut,env(safe-area-inset-top)))] z-50 max-h-[70dvh] overflow-y-auto rounded-2xl border border-border bg-surface p-2 shadow-float"
            data-module-sheet
          >
            <Link
              prefetch={false}
              href="/"
              aria-current={home ? "page" : undefined}
              className={`flex min-h-14 items-center gap-3 rounded-2xl px-3 font-display text-base ${home ? "bg-surface-2 font-semibold" : "font-medium"}`}
            >
              <span className="grid h-9 w-9 place-items-center rounded-xl bg-surface-2 text-fg">
                <LayoutDashboard className="h-5 w-5" aria-hidden />
              </span>
              Accueil
            </Link>
            {categories.map((c) => {
              const on = c.code === active;
              return (
                <Link
                  prefetch={false}
                  key={c.code}
                  href={c.href}
                  aria-current={on ? "page" : undefined}
                  style={toneStyle(c.code)}
                  data-category={c.code}
                  className={`flex min-h-14 items-center gap-3 rounded-2xl px-3 font-display text-base ${on ? "bg-surface-2 font-semibold" : "font-medium"}`}
                >
                  <span className="grid h-9 w-9 place-items-center rounded-xl bg-[var(--tone-soft)] text-[var(--tone)]">
                    <NavIcon name={c.icon} className="h-5 w-5" />
                  </span>
                  {c.label}
                </Link>
              );
            })}
          </nav>
        )}
      </div>
    </>
  );
}
