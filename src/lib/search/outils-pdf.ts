/**
 * Outils d'AltairPDF dans la recherche (C08-291) : « caviarder », « réparer un pdf » ou « numéroter les pages » n'ouvraient que
 * l'aide, ou une page sans rapport (« Pannes », « Ma page Facebook »). L'outil s'ouvre tout prêt. Règles pures, hors de
 * `search/pages.ts` : ce fichier est chargé par des écrans du navigateur, qui n'ont pas besoin du catalogue.
 */
import { TOOLS } from "@/lib/pdf-engine/catalog";
import { bestMatches, matchRank, searchKey } from "@/lib/search/pages";
import type { NavCategory } from "@/lib/shell/categories";
import type { SearchGroup } from "@/lib/services/core/search";

const PAGE = "/altair-pdf";

/** Gestes dits avec le mot « pdf ». */
const AVEC_PDF: Record<string, readonly string[]> = {
  modifier: ["signer un pdf", "remplir un pdf", "remplir un formulaire pdf", "écrire sur un pdf", "annoter un pdf"],
  lire: ["ouvrir un pdf", "voir un pdf"],
  fusionner: ["réunir des pdf", "assembler des pdf", "joindre des pdf", "plusieurs pdf en un"],
  diviser: ["séparer un pdf", "découper un pdf", "couper un pdf"],
  organiser: ["changer l'ordre des pages du pdf"],
  pivoter: ["tourner un pdf", "pdf à l'envers"],
  filigrane: ["tampon sur un pdf"],
  "pdf-vers-image": ["pdf en image", "pdf en jpg", "pdf en photo", "convertir un pdf en image"],
  "images-vers-pdf": ["image en pdf", "photo en pdf", "jpg en pdf", "convertir une photo en pdf"],
  "office-vers-pdf": ["word en pdf", "excel en pdf", "convertir un word en pdf", "convertir un excel en pdf"],
  "pdf-vers-word": ["convertir un pdf en word"],
  "pdf-vers-excel": ["convertir un pdf en excel"],
  proteger: ["mot de passe pdf", "mettre un mot de passe sur un pdf", "verrouiller un pdf"],
  deverrouiller: ["enlever le mot de passe d'un pdf", "débloquer un pdf"],
  caviarder: ["cacher un nom dans un pdf", "masquer un pdf", "noircir un pdf"],
  reparer: ["pdf abîmé", "pdf cassé", "pdf ne s'ouvre pas"],
  compresser: ["pdf trop lourd", "réduire un pdf", "alléger un pdf"],
  comparer: ["différence entre deux pdf"],
};

/** Gestes qui ne se disent que pour un document : proposés même sans le mot « pdf », tapés en entier. */
const SANS_PDF: Record<string, readonly string[]> = {
  modifier: ["remplir un formulaire", "signer un document"],
  fusionner: ["fusionner des documents", "réunir des documents"],
  numeroter: ["numéroter les pages", "numéroter des pages"],
  filigrane: ["filigrane", "mettre un filigrane"],
  "extraire-images": ["extraire les images", "extraire des images"],
  "ocr-pdf": ["ocr", "rendre un scan cherchable"],
  "verifier-facture": ["vérifier une facture", "factur-x", "facturx"],
  metadonnees: ["effacer les métadonnées", "métadonnées"],
  caviarder: ["caviarder", "caviardage", "anonymiser un document"],
  signatures: ["vérifier les signatures", "vérifier une signature"],
  compresser: ["compresser un fichier", "fichier trop lourd"],
};

/** « Fusionner deux pdf », « réunir 3 pdf », « mes pdf » : le nombre ne change pas l'outil. */
const sansNombre = (key: string) =>
  key
    .split(" ")
    .filter((w) => !/^(?:\d+|deux?|trois|plusieurs|ce|cet|cette)$/.test(w))
    .join(" ");

function outils(q: string): { item: SearchGroup["items"][number]; rank: number }[] {
  const key = sansNombre(searchKey(q));
  // « -18 » : il ne reste rien à chercher.
  if (!key) return [];
  const pdf = ` ${key} `.includes(" pdf ") && key !== "pdf";
  const found = TOOLS.flatMap((t) => {
    const words = [...(pdf ? (AVEC_PDF[t.id] ?? []) : []), ...(SANS_PDF[t.id] ?? [])].map(sansNombre);
    // « Facture pdf » cherche ses factures : il faut dire « vérifier » pour vouloir l'outil.
    const label = !pdf || t.id === "verifier-facture" ? "" : /pdf/i.test(t.label) ? t.label : `${t.label} un PDF`;
    const rank = matchRank(sansNombre(searchKey(label)), words, key, key);
    // « Planning pdf » ne demande pas un outil : tous les mots tapés doivent y être.
    if (rank === null || rank >= (label ? 3 : 1)) return [];
    const item = {
      id: `outil:${t.id}`,
      title: t.label,
      detail: `AltairPDF · ${t.hint}`,
      href: `${PAGE}?outil=${t.id}`,
    };
    return [{ item, rank }];
  });
  // Une faute de frappe seulement à défaut de mieux : « réparer un pdf » proposait aussi « Diviser » (séparer).
  const sure = found.filter((f) => f.rank <= 2);
  return sure.length ? sure : found;
}

/** Les pages trouvées, avec l'outil demandé en tête quand ce compte ouvre AltairPDF. */
export function avecOutilsPdf(pages: SearchGroup | null, q: string, menu: readonly NavCategory[]): SearchGroup | null {
  if (!menu.some((c) => c.entries.some((e) => e.href === PAGE))) return pages;
  const found = outils(q);
  if (!found.length) return pages;
  const best = bestMatches(found, 3).items;
  // « Réparer un pdf » n'est pas une panne : à côté de l'outil, seulement la page qui les réunit tous.
  const rest = (pages?.items ?? []).filter((i) => i.href === PAGE || !/\bpdf\b/i.test(q));
  return { key: "pages", label: "Pages", items: [...best, ...rest], exact: true };
}
