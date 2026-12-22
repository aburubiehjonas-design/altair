/**
 * Module d'ALTAIR d'une demande, d'après la page d'où elle a été écrite. À part de `rules.ts`, que le navigateur charge :
 * la liste des modules pèse 9 Ko sur chaque écran.
 */
import { MODULES } from "@/lib/modules/registry";

export const moduleLabel = (slug: string | null | undefined) =>
  !slug ? "Général" : slug === "espace-salarie" ? "Mon espace" : (MODULES.find((m) => m.slug === slug)?.label ?? slug);

/** Rattache une page (« /stocks/inventaires/12 ») au module dont l'adresse est le plus long préfixe. */
export function moduleForPath(path: string | null | undefined): string | null {
  if (!path || !path.startsWith("/")) return null;
  const clean = path.split(/[?#]/)[0]!;
  if (clean === "/") return "accueil";
  if (clean.startsWith("/moi")) return "espace-salarie";
  let best: { slug: string; len: number } | null = null;
  for (const m of MODULES) {
    if (m.href === "/" || m.href.startsWith("/modules/")) continue;
    const root = "/" + m.href.split("/")[1];
    // L'adresse exacte du module l'emporte sur sa seule racine (« /banque/pennylane » = Comptabilité, « /banque/regles » = Banque).
    for (const [prefix, weight] of [
      [m.href, m.href.length],
      [root, root.length - (m.href === root ? 0 : 0.5)],
    ] as const) {
      if ((clean === prefix || clean.startsWith(prefix + "/")) && (!best || weight > best.len))
        best = { slug: m.slug, len: weight };
    }
  }
  return best?.slug ?? null;
}
