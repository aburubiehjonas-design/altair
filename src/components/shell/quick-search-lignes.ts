/** Recherche rapide : lignes proposées pour ce qui est tapé, et message quand il en manque. */
import type { Emergency } from "@/lib/search/secours";
import { parseStringList } from "@/lib/react/use-stored";
import { SPLIT_NOTICE } from "@/lib/search/phrase";
import { matchPages, recentPages, type QuickPage } from "@/lib/shell/quick";
import type { SearchGroup } from "@/lib/services/core/search";

export type Row = {
  id: string;
  href: string;
  label: string;
  detail: string;
  section: string;
  kind: "page" | "recent" | "result" | "all";
};

/** Dernière réponse reçue, avec les mots cherchés. */
export type Found = {
  q: string;
  groups: SearchGroup[];
  failed: boolean;
  expired?: boolean;
  suggestion?: string | null;
  answer?: string | null;
  rule?: string | null;
  ask?: boolean;
  emergency?: Emergency | null;
};

/** Pages récentes tant que rien n'est tapé ; ensuite pages, résultats et lien vers tous les résultats. */
export function quickRows(query: string, found: Found, pages: QuickPage[], recent: string | null): Row[] {
  const q = query.trim();
  if (!q)
    return recentPages(parseStringList(recent), pages, 6).map((p) => ({
      id: `r-${p.href}`,
      href: p.href,
      label: p.label,
      detail: p.group === p.label ? "" : p.group,
      section: "Vos pages",
      kind: "recent",
    }));
  const known = found.q === q && !found.failed && found.groups.length > 0;
  const out: Row[] = matchPages(pages, q, 6, !known).map((p) => ({
    id: `p-${p.href}`,
    href: p.href,
    label: p.label,
    detail: p.group,
    section: "Pages",
    kind: "page",
  }));
  // « Combien ai-je vendu hier » : comme sur la page Recherche, IA.LTAIR donne le chiffre.
  if (found.q === q && found.ask)
    out.unshift({
      id: "question",
      href: `/ialtair?q=${encodeURIComponent(q)}`,
      label: "Poser cette question à IA.LTAIR",
      detail: "",
      section: "",
      kind: "all",
    });
  // « Je peux recongeler ? » : la règle est écrite dans l'aide, avec sa source.
  if (found.q === q && found.rule)
    out.unshift({
      id: "regle",
      href: `/aide?q=${encodeURIComponent(q)}`,
      label: `Lire la réponse : ${found.rule}`,
      detail: "",
      section: "",
      kind: "result",
    });
  if (found.q === q && found.suggestion)
    out.push({
      id: "suggestion",
      href: `/recherche?q=${encodeURIComponent(found.suggestion)}`,
      label: `Vouliez-vous dire « ${found.suggestion} » ?`,
      detail: "",
      section: "",
      kind: "all",
    });
  if (found.q === q)
    for (const g of found.groups)
      for (const it of g.items) {
        if (g.key === "pages" && out.some((r) => r.href.split("?")[0] === it.href.split("?")[0])) continue;
        // Un réglage garde son onglet (« ?onglet=employeur ») : seule la même adresse exacte est une répétition.
        if (g.key === "reglages" && out.some((r) => r.href === it.href)) continue;
        out.push({
          id: `${g.key}-${it.id}`,
          href: it.href,
          label: it.title,
          detail: it.detail,
          section: g.label,
          kind: "result",
        });
      }
  if (q.length >= 2)
    out.push({
      id: "all",
      href: `/recherche?q=${encodeURIComponent(q)}`,
      // Rien trouvé : la page Recherche montre alors les rubriques du menu.
      label: found.q === q && !out.length ? "Voir les rubriques du menu" : `Tous les résultats pour « ${q} »`,
      detail: "",
      section: "",
      kind: "all",
    });
  return out;
}

/** Réponse arrivée pour ce qui est tapé : panne ou coupure dite, liste vide dite (jamais une liste vide sans explication). */
export function quickNotice(answered: boolean, found: Found, rows: Row[]): string | null {
  return !answered
    ? null
    : found.expired
      ? "Votre session est terminée. Reconnectez-vous pour chercher."
      : found.failed
        ? "Une partie de la recherche n'a pas répondu. Vérifiez le réseau, puis réessayez."
        : found.answer
          ? found.answer
          : !found.emergency && rows.every((r) => r.kind === "all")
            ? "Aucun résultat. Vérifiez l'orthographe ou essayez une partie du nom."
            : found.groups.some((g) => g.split)
              ? SPLIT_NOTICE
              : null;
}
