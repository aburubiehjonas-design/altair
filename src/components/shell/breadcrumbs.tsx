"use client";
import { useEffect, useRef, type MouseEvent } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { activeEntry, type NavCategory } from "@/lib/shell/categories";
import { adresseRetour, type ListeQuittee } from "@/lib/web/retour-liste";
import { subPageActive, useSubPageLevels, type SubPage } from "./sub-pages";

const bare = (href: string) => href.split("?")[0]!;

/** Page et filtres d'où un lien touché a mené ici (null après un retour du téléphone ou une ouverture directe). */
function useVenuDe(path: string) {
  const touchee = useRef<ListeQuittee | null>(null);
  const venuDe = useRef<ListeQuittee | null>(null);
  useEffect(() => {
    const clic = () => {
      touchee.current = { path: location.pathname, search: location.search };
    };
    const retour = () => {
      touchee.current = null;
    };
    document.addEventListener("click", clic, true);
    window.addEventListener("popstate", retour);
    return () => {
      document.removeEventListener("click", clic, true);
      window.removeEventListener("popstate", retour);
    };
  }, []);
  useEffect(() => {
    venuDe.current = touchee.current?.path === path ? null : touchee.current;
  }, [path]);
  return venuDe;
}

/**
 * Fil d'Ariane commun (audit UX lot 2c, UX-09), tiré de la navigation : Module › Page › Sous-page, affiché seulement sur une
 * page de détail (une commande, un salarié, un fournisseur ouverts…), là où la colonne ne dit plus où l'on est.
 * Téléphone : seulement « ‹ page parente », en 44 px.
 */
export function Breadcrumbs({ categories }: { categories: readonly NavCategory[] }) {
  const path = usePathname();
  const router = useRouter();
  const venuDe = useVenuDe(path);
  const levels = useSubPageLevels();
  const cur = activeEntry(path, categories);
  if (!cur || path === "/") return null;
  const cat = categories.find((c) => c.code === cur.category);
  const entry = cat?.entries.find((e) => e.href === cur.href);
  if (!cat || !entry) return null;
  const crumbs: { href: string; label: string }[] = [{ href: cat.href, label: cat.label }];
  if (bare(entry.href) !== bare(cat.href) || entry.label !== cat.label)
    crumbs.push({ href: entry.href, label: entry.label });
  const subs: (readonly SubPage[])[] = [
    ...(entry.children?.length ? [entry.children] : []),
    ...levels.map((l) => l.items),
  ];
  // Parent tiré du choix de page (« Page ▾ ») : au téléphone, ce bouton le montre déjà juste en dessous (v0.680).
  let fromPicker = false;
  for (const items of subs) {
    const hit = items.find((i) => subPageActive(path, i));
    if (!hit || bare(hit.href) === bare(crumbs.at(-1)!.href)) continue;
    crumbs.push({ href: hit.href, label: hit.label });
    fromPicker = levels.some((l) => l.items === items);
  }
  // Page de la navigation elle-même : la colonne (ou le bouton « Page ▾ ») dit déjà où l'on est.
  if (crumbs.some((c) => bare(c.href) === path) || [entry.href, ...entry.also].some((h) => bare(h) === path))
    return null;
  const parent = crumbs.at(-1)!;
  const versParent = (e: MouseEvent) => {
    const adresse = adresseRetour(parent.href, path, venuDe.current);
    if (adresse === parent.href || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    router.push(adresse);
  };
  return (
    <nav aria-label="Fil d'Ariane" className="mb-3 print:hidden" data-breadcrumbs>
      <Link
        prefetch={false}
        href={parent.href}
        onClick={versParent}
        className={`inline-flex min-h-11 items-center gap-1 text-sm font-medium text-muted hover:text-fg sm:hidden ${fromPicker ? "max-lg:hidden" : ""}`}
        data-crumb-phone
        // Sous-pages inscrites et parent qui n'en vient pas : le lien reste visible malgré data-subnav-active (globals.css).
        data-keep={levels.length && !fromPicker ? "" : undefined}
      >
        <ChevronLeft className="h-4 w-4" aria-hidden />
        {parent.label}
      </Link>
      <ol className="hidden flex-wrap items-center gap-1 text-meta text-muted sm:flex">
        {crumbs.map((c, i) => (
          <li key={`${c.href}-${i}`} className="flex items-center gap-1">
            {i > 0 && <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden />}
            <Link
              prefetch={false}
              href={c.href}
              onClick={c === parent ? versParent : undefined}
              className="rounded px-0.5 py-1 hover:text-fg hover:underline pointer-coarse:-my-3 pointer-coarse:py-3"
            >
              {c.label}
            </Link>
          </li>
        ))}
      </ol>
    </nav>
  );
}
