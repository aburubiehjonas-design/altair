/** Visite blanche HACCP : les documents demandés en premier, plan de maîtrise sanitaire et formation à l'hygiène (C01-333). */
import type { Visite } from "./visite-blanche-commun";

/** Plan de maîtrise sanitaire. */
export function planSanitaire(v: Visite): void {
  const { i, q, check } = v;
  const base = { id: "documents-pms", domain: "documents", href: `/haccp/pms${q}` } as const;
  check(
    !i.pms.validated
      ? {
          ...base,
          severity: "majeur",
          title: "Plan de maîtrise sanitaire jamais validé",
          why: "C'est le premier document demandé : il dit comment vous maîtrisez l'hygiène, et qui en répond.",
          todo: "Relire le plan déjà rempli par ALTAIR, compléter ce qui manque, puis le valider.",
          cta: "Ouvrir le plan",
        }
      : !i.pms.upToDate
        ? {
            ...base,
            severity: "mineur",
            title: "Le plan de maîtrise sanitaire a changé depuis sa validation",
            why: "Le plan présenté doit être celui que le responsable a lu et validé.",
            todo: "Relire ce qui a changé, puis valider à nouveau.",
            cta: "Relire le plan",
          }
        : i.pms.reviewOverdue
          ? {
              ...base,
              severity: "mineur",
              title: "Revue annuelle du plan de maîtrise sanitaire en retard",
              why: "Un plan jamais relu ne correspond plus à ce qui se fait en cuisine.",
              todo: "Relire le plan, puis le valider à nouveau.",
              cta: "Relire le plan",
            }
          : null,
    { id: "documents-pms", domain: "documents", title: "Plan de maîtrise sanitaire validé et à jour" },
  );
}

/** Formation à l'hygiène : au moins une personne formée par restaurant, et de quoi le prouver. */
export function formationHygiene(v: Visite): void {
  const { i, q, check } = v;
  const { staff, trained, proven } = i.training;
  const base = { id: "documents-formation", domain: "documents", href: `/haccp/personnel${q}` } as const;
  check(
    staff === 0
      ? {
          ...base,
          severity: "mineur",
          title: "Formation à l'hygiène : donnée manquante",
          why: "Un restaurant doit compter au moins une personne formée à l'hygiène, attestation à l'appui.",
          todo: "Ajouter l'équipe, puis l'attestation de la personne formée.",
          cta: "Voir le personnel",
        }
      : trained === 0
        ? {
            ...base,
            severity: "majeur",
            title: "Personne n'est noté comme formé à l'hygiène",
            why: "Un restaurant doit compter au moins une personne formée à l'hygiène, attestation à l'appui.",
            todo: "Ajouter l'attestation de la personne formée, ou inscrire quelqu'un à la formation.",
            cta: "Ajouter une attestation",
          }
        : proven === 0
          ? {
              ...base,
              severity: "mineur",
              title: "Aucune attestation de formation à l'hygiène jointe",
              why: "La formation est notée, mais l'inspecteur demande à voir l'attestation.",
              todo: "Prendre l'attestation en photo et la joindre.",
              cta: "Joindre l'attestation",
            }
          : null,
    { id: "documents-formation", domain: "documents", title: "Formation à l'hygiène prouvée par une attestation" },
  );
}
