"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Avatar } from "./avatar";
import { CircleHelp, UserRound } from "lucide-react";
import { placerVolet } from "@/lib/web/volets-flottants";

/**
 * Menu du compte (UX-29, audit UX v0.462) : la pastille aux initiales ouvre « Mon compte », « Aide » et « Se déconnecter »
 * en toutes lettres. Avant, une icône de déconnexion de 36 px était collée à la pastille et déconnectait en un clic.
 * `logout` : le formulaire de déconnexion (action serveur), rendu par la mise en page.
 */
export function AccountMenu({
  initials,
  photo = null,
  name,
  role,
  logout,
  pagesOpen = true,
}: {
  initials: string;
  photo?: string | null;
  name: string;
  role: string;
  logout: ReactNode;
  /** false : compte « Mon planning » seul (audit des applis AP-09), ces pages le renverraient à son pointage. */
  pagesOpen?: boolean;
}) {
  // Ouvert pour une page donnée : changer de page le referme sans effet ni état en double.
  const [openAt, setOpenAt] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const path = usePathname();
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
  const row =
    "flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-medium text-fg hover:bg-surface-2";
  return (
    <div ref={box} className="relative" data-account-menu>
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((v) => !v)}
        className="grid h-11 w-11 place-items-center rounded-full hover:bg-surface/70"
        // Les initiales affichées font partie du nom (commande vocale) ; entre parenthèses, elles ne comptent pas.
        aria-label={`Mon compte : ${name}, ${role}, ${initials}`}
        title={`${name} · ${role}`}
      >
        <Avatar initials={initials} photo={photo} className="h-8 w-8 font-display text-xs" />
      </button>
      {open && (
        <div
          ref={placerVolet}
          role="menu"
          aria-label="Mon compte"
          className="absolute right-0 top-12 z-50 w-64 max-w-[calc(100vw-1rem)] rounded-2xl border border-border bg-surface p-1.5 shadow-float"
        >
          <div className="border-b border-border px-3 pb-2 pt-1.5">
            <p className="truncate text-sm font-semibold text-fg">{name}</p>
            <p className="truncate text-xs text-muted">{role}</p>
          </div>
          {pagesOpen && (
            <div className="pt-1">
              <Link prefetch={false} role="menuitem" href="/profil" className={row}>
                <UserRound className="h-4 w-4 text-muted" aria-hidden />
                Mon compte
              </Link>
              <Link
                prefetch={false}
                role="menuitem"
                href={path && !path.startsWith("/aide") ? `/aide?${new URLSearchParams({ depuis: path })}` : "/aide"}
                className={row}
              >
                <CircleHelp className="h-4 w-4 text-muted" aria-hidden />
                Aide
              </Link>
            </div>
          )}
          <div className="mt-1 border-t border-border pt-1" data-account-logout>
            {logout}
          </div>
        </div>
      )}
    </div>
  );
}
