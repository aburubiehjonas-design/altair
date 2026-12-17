/**
 * Note de qualité du code (audit du 15/12/2026, rapport « Rendre le code du site et des applis irréprochable »).
 * Dix axes notés sur 10 ; la note sur 100 est la moyenne × 10, arrondie. Chaque évaluation est datée et décrit ce qui
 * a été mesuré : ce n'est pas un chiffre calculé en direct (les mesures en direct sont dans la carte du code).
 */
export type QualityAxis =
  | "architecture"
  | "noms"
  | "codeMort"
  | "lisibilite"
  | "typage"
  | "tests"
  | "securite"
  | "perf"
  | "applis"
  | "docs";

export const QUALITY_AXES: { key: QualityAxis; label: string; measure: string }[] = [
  {
    key: "architecture",
    label: "Architecture",
    measure: "Couches respectées (test d'architecture), aucune requête en base depuis un écran",
  },
  { key: "noms", label: "Noms et rangement", measure: "Dossiers par domaine, noms homogènes (achats / purchasing…)" },
  { key: "codeMort", label: "Code mort", measure: "Fichiers et exports inutilisés (knip en CI)" },
  { key: "lisibilite", label: "Lisibilité", measure: "Formateur, longueur des lignes et des fichiers" },
  { key: "typage", label: "Typage et React", measure: "TypeScript strict, règles React à zéro avertissement" },
  { key: "tests", label: "Tests", measure: "Tests unitaires, intégration et bout en bout verts en CI" },
  { key: "securite", label: "Sécurité", measure: "Dépendances auditées, SQL paramétré, redirections, secrets" },
  { key: "perf", label: "Performance et build", measure: "Taille de l'image, temps de build, requêtes" },
  { key: "applis", label: "Applications mobiles", measure: "Même Node partout, compilation en CI, stores" },
  { key: "docs", label: "Documentation", measure: "README à jour, architecture, guide de contribution, docs rangées" },
];

export type QualityEvaluation = { date: string; version: string; label: string; scores: Record<QualityAxis, number> };

/** Évaluations successives, la plus ancienne d'abord. */
export const QUALITY_EVALUATIONS: QualityEvaluation[] = [
  {
    date: "2026-12-15",
    version: "0.462",
    label: "Audit initial",
    scores: {
      architecture: 7,
      noms: 6,
      codeMort: 5.5,
      lisibilite: 5,
      typage: 7.5,
      tests: 8.5,
      securite: 8.5,
      perf: 6.5,
      applis: 7,
      docs: 5,
    },
  },
  {
    date: "2026-12-15",
    version: "0.485",
    label: "Après les lots 1, 2, 3 et 5",
    scores: {
      architecture: 7.5,
      noms: 6,
      codeMort: 8.5,
      lisibilite: 5.5,
      typage: 9,
      tests: 8.5,
      securite: 9,
      perf: 8,
      applis: 7.5,
      docs: 8,
    },
  },
  {
    date: "2026-12-16",
    version: "0.488",
    label: "Après le lot 6",
    scores: {
      architecture: 7.5,
      noms: 6,
      codeMort: 8.5,
      lisibilite: 5.5,
      typage: 9,
      tests: 9.5,
      securite: 9,
      perf: 8,
      applis: 8.5,
      docs: 8,
    },
  },
  {
    date: "2026-12-17",
    version: "0.524",
    label: "Après le lot 4",
    scores: {
      architecture: 8,
      noms: 8.5,
      codeMort: 8.5,
      lisibilite: 8,
      typage: 9,
      tests: 9.5,
      securite: 9,
      perf: 8,
      applis: 8.5,
      docs: 8.5,
    },
  },
];

/** Lots restants et note visée après chacun (rapport d'audit). Les 6 lots sont faits (v0.524). */
export const QUALITY_NEXT: { lot: string; target: number }[] = [];

/** Note sur 100 : moyenne des axes × 10, arrondie à l'unité. */
export function qualityScore(scores: Record<QualityAxis, number>): number {
  const values = QUALITY_AXES.map((a) => scores[a.key]);
  return Math.round((values.reduce((n, v) => n + v, 0) / values.length) * 10);
}
