"use client";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";

// Champs de recherche filtrés dans la page. Un champ nommé part dans l'adresse (« ?q= ») : le navigateur le garde déjà.
const FIELDS = ["[type=search]", "[placeholder^=Cherch]", "[placeholder^=Recherch]"]
  .map((s) => `main input${s}:not([name])`)
  .join();

type Kept = { y: number; words: Map<string, string> };

/** Un champ se reconnaît à son texte d'aide et à son rang parmi ceux qui ont le même. */
function fields(): Map<string, HTMLInputElement> {
  const out = new Map<string, HTMLInputElement>();
  for (const f of document.querySelectorAll<HTMLInputElement>(FIELDS)) {
    let n = 0;
    while (out.has(`${f.placeholder}#${n}`)) n++;
    out.set(`${f.placeholder}#${n}`, f);
  }
  return out;
}

/** Remplit comme une frappe, pour que l'état React de la page suive. */
function type(field: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * Bouton « retour » (audit du 23/12, tour 34) : on cherche un produit, on ouvre sa fiche, on revient ; la recherche était
 * effacée et la liste repartait entière. Les mots cherchés et la position sont repris, seulement au retour arrière ou avant.
 * Gardés en mémoire, jamais écrits dans le navigateur.
 */
export function KeepSearch() {
  const path = usePathname();
  const query = useSearchParams().toString();
  const pages = useRef(new Map<string, Kept>());
  // Page réellement affichée : au retour, l'adresse change avant l'écran.
  const shown = useRef("");
  useEffect(() => {
    shown.current = path + (query ? `?${query}` : "");
  }, [path, query]);

  useEffect(() => {
    const here = () => {
      const q = new URLSearchParams(location.search).toString();
      return location.pathname + (q ? `?${q}` : "");
    };
    const onInput = (e: Event) => {
      if (!(e.target instanceof HTMLInputElement) || !e.target.matches(FIELDS)) return;
      const words = new Map([...fields()].filter(([, f]) => f.value).map(([k, f]) => [k, f.value]));
      if (words.size) pages.current.set(here(), { y: window.scrollY, words });
      else pages.current.delete(here());
    };
    let timer: ReturnType<typeof setTimeout>;
    const onClick = () => {
      clearTimeout(timer);
      const kept = pages.current.get(here());
      if (kept) kept.y = window.scrollY;
    };
    const onPop = () => {
      clearTimeout(timer);
      const page = here();
      const kept = pages.current.get(page);
      if (!kept) return;
      const { y, words } = kept;
      // La page peut arriver après l'adresse, et la liste après la page : essais pendant 3 secondes, puis on n'y touche plus.
      const attempt = (left: number) => {
        const found = shown.current === page ? fields() : new Map<string, HTMLInputElement>();
        const ready = [...words].filter(([k]) => found.has(k));
        if (!ready.length) {
          if (left) timer = setTimeout(() => attempt(left - 1), 100);
          return;
        }
        for (const [k, value] of ready) {
          const field = found.get(k);
          if (field && !field.value) type(field, value);
        }
        timer = setTimeout(() => window.scrollTo({ top: y, behavior: "instant" }), 60);
      };
      timer = setTimeout(() => attempt(30), 0);
    };
    document.addEventListener("input", onInput);
    document.addEventListener("click", onClick, true);
    window.addEventListener("popstate", onPop);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("input", onInput);
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("popstate", onPop);
    };
  }, []);
  return null;
}
