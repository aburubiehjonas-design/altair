"use client";
import { useEffect, useRef, type MouseEvent } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { adresseRetour, type ListeQuittee } from "@/lib/web/retour-liste";
import { LienIci } from "@/components/ui/lien-ici";
import { crumbTrail, useNavCategories } from "./crumb-trail";
import { useSubPageLevels } from "./sub-pages";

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
export function Breadcrumbs() {
  const path = usePathname();
  const router = useRouter();
  const venuDe = useVenuDe(path);
  const levels = useSubPageLevels();
  const trail = crumbTrail(
    path,
    useNavCategories(),
    levels.map((l) => l.items),
  );
  if (!trail) return null;
  const { crumbs, fromPicker } = trail;
  const parent = crumbs.at(-1)!;
  const versParent = (e: MouseEvent) => {
    const adresse = adresseRetour(parent.href, path, venuDe.current);
    if (adresse === parent.href || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    router.push(adresse);
  };
  return (
    <nav aria-label="Fil d'Ariane" className="mb-3 print:hidden" data-breadcrumbs>
      <LienIci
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
      </LienIci>
      <ol className="hidden flex-wrap items-center gap-1 text-meta text-muted sm:flex">
        {crumbs.map((c, i) => (
          <li key={`${c.href}-${i}`} className="flex items-center gap-1">
            {i > 0 && <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden />}
            <LienIci
              prefetch={false}
              href={c.href}
              onClick={c === parent ? versParent : undefined}
              className="rounded px-0.5 py-1 hover:text-fg hover:underline pointer-coarse:-my-3 pointer-coarse:py-3"
            >
              {c.label}
            </LienIci>
          </li>
        ))}
      </ol>
    </nav>
  );
}
