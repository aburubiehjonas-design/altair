"use client";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ChevronDown } from "lucide-react";
import { LienIci } from "@/components/ui/lien-ici";
import { crumbTrail, useNavCategories } from "./crumb-trail";
import { NavHereMarker, subPageActive, useRegisterSubPages, type SubPage } from "./sub-pages";

/**
 * Sous-pages d'un module. `match` : préfixes supplémentaires qui activent l'entrée ; `exclude` : préfixes qui ne l'activent jamais.
 * `phoneHiddenAt` : pages où le choix de page est masqué sur téléphone (accueil d'un module déjà pensé pour le doigt).
 *
 * Une seule navigation (audit UX lot 2b, UX-01) : à l'ordinateur, les sous-pages s'affichent dans la colonne de gauche,
 * sous l'entrée active (sub-pages.tsx) ; la rangée d'onglets ne reste dans la page que si la colonne est repliée en icônes.
 * Au téléphone et à la tablette en portrait, un seul bouton « Page ▾ » ouvre la liste des pages du module.
 */
/** Titre de la page affichée (premier h1 de <main>), suivi quand la page change. */
const mainTitle = () => document.querySelector("main h1")?.textContent ?? "";
const watchMain = (onChange: () => void) => {
  const o = new MutationObserver(onChange);
  o.observe(document.body, { childList: true, subtree: true, characterData: true });
  return () => o.disconnect();
};

/** Nom de la liste des pages (« Sections HACCP » → « Pages HACCP »). */
export const listLabel = (label: string) => label.replace(/^(Sections?|Pages?)\b\s*/i, "Pages ").trim() || "Pages";

/** `register={false}` : la page inscrit elle-même ses niveaux (onglets RH) ; seul le bouton du téléphone est rendu. */
export function SubNav({
  items,
  label,
  phoneHiddenAt = [],
  depth = 0,
  register = true,
}: {
  items: SubPage[];
  label: string;
  phoneHiddenAt?: string[];
  depth?: number;
  register?: boolean;
}) {
  const path = usePathname();
  useRegisterSubPages(label, items, depth, register);
  const current = items.find((i) => subPageActive(path, i));
  const categories = useNavCategories();
  const parentInPicker = register && !!crumbTrail(path, categories, [items])?.fromPicker;
  const [openAt, setOpenAt] = useState<string | null>(null);
  const open = openAt === path;
  const bouton = useRef<HTMLButtonElement>(null);
  // Échap ferme la liste, comme le menu des modules, et rend le curseur au bouton (C10-089).
  useEffect(() => {
    if (!open) return;
    const fermer = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      setOpenAt(null);
      bouton.current?.focus({ preventScroll: true });
    };
    document.addEventListener("keydown", fermer);
    return () => document.removeEventListener("keydown", fermer);
  }, [open]);
  // Audit design v0.705 D-04 (v0.751) : au téléphone, le choix de page n'est plus un second titre en pastille. Il devient une
  // petite ligne au-dessus du titre de la page. Quand le titre dit déjà la même chose (« Avis » / « Avis »), la ligne nomme
  // la liste (« Pages Marketing ▾ ») au lieu de répéter le mot ; rien n'est retiré, la liste s'ouvre pareil.
  const title = useSyncExternalStore(watchMain, mainTitle, () => "");
  const norm = (t: string) => t.trim().toLocaleLowerCase("fr");
  const sameAsTitle = !!current && norm(title) === norm(current.label);
  const shown = current && !sameAsTitle ? current.label : listLabel(label);
  return (
    <div className="print:hidden" data-subnav>
      {register && <NavHereMarker items={items} />}
      {/* Audit vitesse 21/12, complété le 24/12 : dès le rendu serveur, signale que le bouton « Page ▾ » montre déjà la page
          parente. Au téléphone, le fil d'Ariane ne montre alors pas « ‹ page parente », au lieu de l'afficher puis de le
          retirer (CLS 0,038). */}
      {parentInPicker && <span hidden data-subnav-active />}
      <div
        className={`relative -mt-2 mb-1 lg:hidden ${phoneHiddenAt.includes(path) ? "hidden" : ""}`}
        data-subnav-picker
        // Clavier : Échap referme la liste et revient au bouton, comme le choix du module (C05-132).
        onKeyDown={(e) => {
          if (e.key !== "Escape" || !open) return;
          setOpenAt(null);
          e.currentTarget.querySelector<HTMLButtonElement>("[aria-expanded]")?.focus();
        }}
      >
        <button
          ref={bouton}
          type="button"
          aria-expanded={open}
          aria-haspopup="true"
          onClick={() => setOpenAt(open ? null : path)}
          className="-ml-1 inline-flex min-h-11 max-w-full items-center gap-1 rounded-lg px-1 text-sm font-medium text-muted hover:text-fg touch-manipulation"
        >
          <span className="sr-only">{label} : </span>
          <span className="truncate">{shown}</span>
          <ChevronDown className={`h-4 w-4 shrink-0 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
        </button>
        {open && (
          <>
            <button
              type="button"
              aria-label="Fermer la liste des pages"
              tabIndex={-1}
              className="fixed inset-0 z-30 cursor-default"
              onClick={() => setOpenAt(null)}
            />
            <nav
              aria-label={label}
              className="absolute left-0 top-full z-40 mt-2 max-h-[70vh] w-[min(20rem,calc(100vw-2rem))] overflow-y-auto rounded-2xl border border-border bg-surface p-1.5 shadow-lg"
            >
              {items.map((i) => {
                const active = i === current;
                return (
                  <LienIci
                    prefetch={false}
                    key={i.href}
                    href={i.href}
                    aria-current={active ? "page" : undefined}
                    onClick={() => setOpenAt(null)}
                    className={`flex min-h-12 items-center gap-2 rounded-xl px-3 text-body touch-manipulation ${active ? "bg-accent-soft font-semibold text-accent" : "font-medium text-fg hover:bg-surface-2"}`}
                  >
                    <span className="flex-1 truncate">{i.label}</span>
                    {i.badge ? (
                      <span className="grid h-5 min-w-5 place-items-center rounded-full bg-ko-bright px-1 text-xs font-bold text-white">
                        {i.badge}
                      </span>
                    ) : null}
                  </LienIci>
                );
              })}
            </nav>
          </>
        )}
      </div>
      {/* Colonne repliée en icônes (ou planning sur tablette paysage) : les sous-pages restent en onglets dans la page. */}
      {register && (
        <div className="page-subnav relative mb-7 hidden border-b border-border">
          <nav aria-label={label} className="-mb-px flex gap-1 overflow-x-auto [scrollbar-width:none]">
            {items.map((i) => (
              <LienIci
                prefetch={false}
                key={i.href}
                href={i.href}
                aria-current={i === current ? "page" : undefined}
                className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-t-lg border-b-2 px-3 py-2.5 text-sm ${i === current ? "border-accent font-semibold text-fg" : "border-transparent font-medium text-muted hover:bg-surface-2/60 hover:text-fg"}`}
              >
                {i.label}
              </LienIci>
            ))}
          </nav>
        </div>
      )}
    </div>
  );
}
