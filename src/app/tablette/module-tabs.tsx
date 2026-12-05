"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/components/ui/cn";

/** Onglets du bas d'une tablette de service : Accueil puis ses modules (jusqu'à 6 visibles, le reste depuis l'accueil). */
export function ModuleTabs({ items }: { items: { href: string; label: string }[] }) {
  const path = usePathname();
  const tabs = [{ href: "/tablette", label: "Accueil" }, ...items].slice(0, 6);
  // Le module le plus précis gagne (Inventaires plutôt que Stocks).
  const active = [...tabs].sort((a, b) => b.href.length - a.href.length).find((t) => path === t.href || path.startsWith(`${t.href}/`))?.href;
  return (
    <nav aria-label="Modules de la tablette" className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur">
      <ul className="mx-auto flex max-w-5xl">
        {tabs.map((t) => (
          <li key={t.href} className="min-w-0 flex-1">
            <Link href={t.href} aria-current={active === t.href ? "page" : undefined}
              className={cn("flex h-16 items-center justify-center px-1 text-center text-xs font-semibold leading-tight touch-manipulation", active === t.href ? "text-accent" : "text-muted hover:text-fg")}>
              {t.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
