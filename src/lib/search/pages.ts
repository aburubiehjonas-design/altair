/**
 * Pages du menu dans la recherche (audit 100/100 C-12) : « planning », « facture », « allergène », « loyer » ouvrent la page
 * du menu qui en parle. Règle pure : on ne cherche que dans les entrées déjà filtrées par les droits et les modules
 * (`categoriesFor`), donc aucun résultat ne mène à « Accès refusé ».
 */
import type { NavCategory } from "@/lib/shell/categories";
import type { SearchGroup } from "@/lib/services/core/search";

/** Accents, casse et pluriel simple ignorés. */
export const searchKey = (v: string) =>
  v
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .map((w) => (w.length > 3 ? w.replace(/(s|x)$/, "") : w))
    .join(" ");

/** Mots courants qui ne sont pas dans le titre de la page (chemin de la page → mots). */
export const PAGE_WORDS: Record<string, readonly string[]> = {
  "/finance/charges-fixes": ["loyer", "bail", "électricité", "gaz", "eau", "assurance"],
  "/finance/masse-salariale": ["salaires", "paie", "charges patronales"],
  "/finance/abonnements": ["logiciel", "téléphone", "abonnement"],
  "/finance/factures": ["facture", "pennylane"],
  "/achats/factures": ["facture", "fournisseur"],
  "/haccp/releves": ["température", "frigo", "congélateur", "chambre froide"],
  "/haccp/equipements": ["frigo", "congélateur", "chambre froide", "équipement"],
  "/haccp/allergenes": ["allergène", "allergie"],
  "/haccp/tracabilite": ["lot", "étiquette", "traçabilité", "dlc"],
  "/haccp/nettoyage": ["ménage", "plan de nettoyage"],
  "/haccp/receptions": ["livraison", "réception"],
};

/**
 * Pages d'un module qui ne sont pas dans la colonne du menu (le HACCP s'ouvre sur ses tuiles) : proposées seulement si le
 * module est dans le menu du compte ET que le droit de la page (le même que son `requirePage`) est accordé.
 */
export const MODULE_PAGES: Record<string, readonly { href: string; label: string; permission: string }[]> = {
  "/haccp": [
    { href: "/haccp/releves", label: "Relevés de température", permission: "haccp.record" },
    { href: "/haccp/equipements", label: "Équipements HACCP", permission: "haccp.view" },
    { href: "/haccp/allergenes", label: "Allergènes", permission: "haccp.view" },
    { href: "/haccp/tracabilite", label: "Traçabilité", permission: "haccp.view" },
    { href: "/haccp/nettoyage", label: "Plan de nettoyage", permission: "haccp.view" },
    { href: "/haccp/receptions", label: "Contrôles à réception", permission: "haccp.view" },
    { href: "/haccp/actions-correctives", label: "Actions correctives", permission: "haccp.view" },
    { href: "/haccp/dossier", label: "Dossier HACCP", permission: "haccp.view" },
  ],
};

export function searchPages(
  categories: readonly NavCategory[],
  rawQuery: string,
  can: (permission: string) => boolean = () => false,
  limit = 6,
): SearchGroup | null {
  const q = searchKey(rawQuery);
  if (q.length < 2) return null;
  const seen = new Set<string>();
  const items: SearchGroup["items"] = [];
  const consider = (href: string, label: string, where: string) => {
    const path = href.split("?")[0]!;
    if (seen.has(path)) return;
    const words = [label, ...(PAGE_WORDS[path] ?? [])].map(searchKey);
    if (!words.some((w) => w.includes(q) || (q.length >= 4 && q.includes(w) && w.length >= 4))) return;
    seen.add(path);
    items.push({ id: `page:${path}`, title: label, detail: where, href });
  };
  for (const c of categories)
    for (const e of c.entries) {
      const under = e.label === c.label ? c.label : `${c.label} › ${e.label}`;
      consider(e.href, e.label, c.label);
      for (const ch of e.children ?? []) consider(ch.href, ch.label, under);
      for (const sub of MODULE_PAGES[e.href] ?? []) if (can(sub.permission)) consider(sub.href, sub.label, under);
    }
  return items.length ? { key: "pages", label: "Pages", items: items.slice(0, limit) } : null;
}
