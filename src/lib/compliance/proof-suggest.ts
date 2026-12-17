/**
 * Justificatif proposé automatiquement (v0.96) : parmi les documents déjà rangés dans ALTAIR, celui qui ressemble le plus
 * à l'obligation (catégorie liée au domaine, mots communs avec l'intitulé, non échu). C'est une **proposition** :
 * l'état ne passe à « vérifié » que lorsque le responsable confirme (aucune vérification automatique).
 */
import { INSPECTORS } from "./inspections";

export type ProofCandidate = { id: string; title: string; category: string; dueState: string };

/** Catégories de documents liées à un domaine (union des organismes qui contrôlent ce domaine). */
export function categoriesForDomain(domain: string): Set<string> {
  return new Set(
    INSPECTORS.filter((i) => (i.domains as readonly string[]).includes(domain)).flatMap(
      (i) => i.docCategories as readonly string[],
    ),
  );
}

const STOP = new Set([
  "obligation",
  "registre",
  "document",
  "documents",
  "etablissement",
  "affichage",
  "controle",
  "controles",
  "attestation",
  "justificatif",
  "salaries",
  "personnel",
  "periodique",
  "periodiques",
  "obligatoire",
  "relative",
  "relatives",
]);
/** Mots significatifs : minuscules, sans accents, 4 lettres et plus, sans mots trop généraux. */
export function keywords(text: string): Set<string> {
  const plain = text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  return new Set(
    (plain.match(/[a-z0-9]{4,}/g) ?? [])
      .map((w) => (w.endsWith("s") && w.length > 4 ? w.slice(0, -1) : w))
      .filter((w) => !STOP.has(w) && !STOP.has(`${w}s`)),
  );
}

/** Meilleur document candidat pour une obligation, ou null s'il n'y a aucun rapprochement net. */
export function suggestProof(
  obligation: { title: string; domain: string; code?: string },
  docs: readonly ProofCandidate[],
): ProofCandidate | null {
  const cats = categoriesForDomain(obligation.domain);
  const words = keywords(`${obligation.title} ${obligation.code?.replace(/-/g, " ") ?? ""}`);
  let best: { d: ProofCandidate; score: number } | null = null;
  for (const d of docs) {
    if (d.dueState === "expired") continue;
    const common = [...keywords(d.title)].filter((w) => words.has(w)).length;
    if (!common) continue;
    const score = common * 2 + (cats.has(d.category) ? 1 : 0);
    if (!best || score > best.score) best = { d, score };
  }
  return best && best.score >= 2 ? best.d : null;
}
