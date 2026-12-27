/** Visite blanche HACCP : ce qui touche les locaux et le suivi (nettoyage, nuisibles, autocontrôles). */
import { pct, days, completionGap, type Visite } from "./visite-blanche-commun";

/** Nettoyage. */
export function nettoyage(v: Visite): void {
  const { i, q, gaps, check } = v;
  if (i.cleaningTasks === 0) {
    gaps.push({
      id: "nettoyage-plan",
      domain: "nettoyage",
      severity: "majeur",
      title: "Pas de plan de nettoyage",
      why: "Le plan de nettoyage (quoi, quand, avec quel produit, qui) fait partie du plan de maîtrise sanitaire demandé au contrôle.",
      todo: "Créer le plan en un clic avec le modèle proposé, puis l'ajuster.",
      href: `/haccp/nettoyage${q}`,
      cta: "Créer le plan de nettoyage",
    });
  } else {
    check(
      completionGap(i.cleaning, {
        id: "nettoyage-fait",
        domain: "nettoyage",
        what: "Nettoyage quotidien",
        why: "Un poste de nettoyage non coché, c'est un nettoyage qu'on ne peut pas prouver.",
        todo: "Cocher chaque poste juste après l'avoir fait.",
        href: `/haccp/nettoyage${q}`,
        cta: "Cocher le nettoyage",
      }),
      {
        id: "nettoyage-fait",
        domain: "nettoyage",
        title: i.cleaning.expected
          ? `Plan de nettoyage suivi (${pct(i.cleaning)} %)`
          : i.cleaningPeriodic.total === i.cleaningTasks
            ? "Plan de nettoyage en place, sans poste quotidien"
            : "Plan de nettoyage en place, pas encore de jour complet à juger",
      },
    );
    // C01-353 : la hotte du mois, jamais refaite depuis trois mois, laissait « Plan de nettoyage suivi (100 %) ».
    const { total, neverDone, forgotten } = i.cleaningPeriodic;
    const n = forgotten.length;
    check(
      n > 0
        ? {
            id: "nettoyage-periodique",
            domain: "nettoyage",
            severity: "mineur",
            title:
              n > 1
                ? `${n} nettoyages de la semaine ou du mois oubliés`
                : `Nettoyage de la semaine ou du mois oublié : ${forgotten[0]}`,
            why: "L'inspecteur regarde les hottes, les murs et les chambres froides autant que les plans de travail.",
            todo: `Faire puis cocher : ${forgotten.slice(0, 4).join(", ")}${n > 4 ? "…" : ""}.`,
            href: `/haccp/nettoyage${q}`,
            cta: "Voir le nettoyage",
          }
        : null,
      total > neverDone
        ? { id: "nettoyage-periodique", domain: "nettoyage", title: "Nettoyages de la semaine et du mois à jour" }
        : null,
    );
  }
}

/** Nuisibles. */
export function nuisibles(v: Visite): void {
  const { i, q, gaps, check } = v;
  if (!i.pest.contract) {
    gaps.push({
      id: "nuisibles-contrat",
      domain: "nuisibles",
      severity: "majeur",
      title: "Pas de lutte contre les nuisibles enregistrée",
      why: "L'inspecteur demande le plan de lutte (contrat du prestataire, plan des appâts, passages).",
      todo: "Enregistrer le contrat du prestataire et le plan des pièges.",
      href: `/haccp/nuisibles${q}`,
      cta: "Ajouter le contrat",
    });
  } else {
    const activity = i.pest.lastActivity;
    check(
      activity === "forte"
        ? {
            id: "nuisibles-activite",
            domain: "nuisibles",
            severity: "urgent",
            title: "Forte activité de nuisibles au dernier passage",
            why: "Des nuisibles actifs en cuisine peuvent entraîner une fermeture administrative.",
            todo: "Appeler le prestataire, boucher les entrées, protéger les denrées et noter le traitement.",
            href: `/haccp/nuisibles${q}`,
            cta: "Voir les passages",
          }
        : activity === "faible"
          ? {
              id: "nuisibles-activite",
              domain: "nuisibles",
              severity: "mineur",
              title: "Activité faible de nuisibles au dernier passage",
              why: "Une activité, même faible, doit être suivie jusqu'à disparaître.",
              todo: "Vérifier avec le prestataire que le traitement est fait et noter le prochain passage.",
              href: `/haccp/nuisibles${q}`,
              cta: "Voir les passages",
            }
          : // C01-159 : sans passage, ou sans constat, la visite blanche annonçait « Aucune activité ».
            !i.pest.visited
            ? {
                id: "nuisibles-activite",
                domain: "nuisibles",
                severity: "mineur",
                title: "Aucun passage du prestataire nuisibles au registre",
                why: "L'inspecteur demande les bons de passage.",
                todo: "Noter le dernier passage et joindre le bon.",
                href: `/haccp/nuisibles${q}`,
                cta: "Noter un passage",
              }
            : activity === null
              ? {
                  id: "nuisibles-activite",
                  domain: "nuisibles",
                  severity: "mineur",
                  title: "Constat du dernier passage nuisibles non renseigné",
                  why: "Sans constat, rien ne montre qu'il n'y a pas d'activité.",
                  todo: "Faire signer le technicien sur son lien, ou joindre le bon de passage et noter l'activité.",
                  href: `/haccp/nuisibles${q}`,
                  cta: "Voir les passages",
                }
              : null,
      { id: "nuisibles-activite", domain: "nuisibles", title: "Aucune activité de nuisibles au dernier passage" },
    );
    check(
      i.pest.contractExpired
        ? {
            id: "nuisibles-suivi",
            domain: "nuisibles",
            severity: "majeur",
            title: "Le contrat de lutte contre les nuisibles est terminé",
            why: "Sans contrat en cours, plus personne ne surveille les pièges.",
            todo: "Renouveler le contrat et l'enregistrer.",
            href: `/haccp/nuisibles${q}`,
            cta: "Mettre à jour le contrat",
          }
        : i.pest.late
          ? {
              id: "nuisibles-suivi",
              domain: "nuisibles",
              severity: "mineur",
              title: "Passage du prestataire nuisibles en retard",
              why: "Les passages doivent suivre la fréquence du contrat.",
              todo: "Relancer le prestataire puis enregistrer son passage.",
              href: `/haccp/nuisibles${q}`,
              cta: "Enregistrer un passage",
            }
          : !i.pest.scheduled
            ? {
                id: "nuisibles-suivi",
                domain: "nuisibles",
                severity: "mineur",
                title: "Fréquence des passages nuisibles non renseignée",
                why: "Sans elle, un passage oublié ne se voit pas.",
                todo: "Indiquer le nombre de passages par an et le début du contrat.",
                href: `/haccp/nuisibles${q}`,
                cta: "Compléter le contrat",
              }
            : null,
      { id: "nuisibles-suivi", domain: "nuisibles", title: "Passages du prestataire à jour" },
    );
  }
}

/** Autocontrôles et actions correctives. */
export function autocontroles(v: Visite): void {
  const { i, q, gaps, ok, check } = v;
  const old = i.correctiveOldestDays ?? 0;
  check(
    i.correctiveOpen > 0
      ? {
          id: "autocontroles-actions",
          domain: "autocontroles",
          severity: old > 2 ? "majeur" : "mineur",
          title: `${i.correctiveOpen} anomalie${i.correctiveOpen > 1 ? "s" : ""} sans action corrective notée${old > 2 ? `, la plus ancienne depuis ${days(old)}` : ""}`,
          why: "Un relevé hors plage n'est pas une faute ; ne rien noter de ce qu'on a fait, si.",
          todo: "Pour chaque anomalie, écrire ce qui a été fait (produit jeté, frigo réglé, réparateur appelé).",
          href: `/haccp/actions-correctives${q}`,
          cta: "Noter les actions",
        }
      : null,
    { id: "autocontroles-actions", domain: "autocontroles", title: "Toutes les anomalies ont leur action corrective" },
  );
  if (i.checklistTemplates > 0) {
    check(
      completionGap(i.checklists, {
        id: "autocontroles-listes",
        domain: "autocontroles",
        what: "Listes de contrôle",
        why: "Les listes d'ouverture et de fermeture prouvent que les vérifications sont faites chaque jour.",
        todo: "Remplir la liste à chaque ouverture et fermeture.",
        href: `/haccp/checklists${q}`,
        cta: "Remplir une liste",
      }),
      {
        id: "autocontroles-listes",
        domain: "autocontroles",
        title: i.checklists.expected
          ? `Listes de contrôle remplies (${pct(i.checklists)} %)`
          : "Listes de contrôle en place, pas encore de jour complet à juger",
      },
    );
  }
  if (i.lab.nonConform12m > 0) {
    gaps.push({
      id: "autocontroles-labo",
      domain: "autocontroles",
      severity: "majeur",
      title: `${i.lab.nonConform12m} analyse${i.lab.nonConform12m > 1 ? "s" : ""} de laboratoire non conforme${i.lab.nonConform12m > 1 ? "s" : ""}, sans analyse conforme depuis`,
      why: "Une analyse non conforme doit être suivie d'une correction et d'une nouvelle analyse.",
      todo: "Relire le rapport, corriger la cause, et prévoir une analyse de contrôle.",
      href: `/haccp/laboratoire${q}`,
      cta: "Voir les analyses",
    });
  } else if (i.lab.overdueResults > 0) {
    // C01-349 : un prélèvement sans résultat depuis des semaines passait pour « Analyses de laboratoire à jour ».
    const n = i.lab.overdueResults;
    gaps.push({
      id: "autocontroles-labo",
      domain: "autocontroles",
      severity: "mineur",
      title: n > 1 ? `${n} résultats d'analyse toujours attendus` : "Un résultat d'analyse toujours attendu",
      why: "Un prélèvement sans résultat ne prouve rien, et une analyse non conforme resterait sans suite.",
      todo: "Demander le rapport au laboratoire, puis noter le résultat.",
      href: `/haccp/laboratoire${q}`,
      cta: "Noter le résultat",
    });
  } else if (!i.lab.contract && !i.lab.visits12m) {
    gaps.push({
      id: "autocontroles-labo",
      domain: "autocontroles",
      severity: "conseil",
      title: "Pas d'analyses de laboratoire enregistrées",
      why: "Pas obligatoire pour tous, mais des analyses régulières (surfaces, plats) prouvent que le nettoyage et les cuissons sont efficaces.",
      todo: "Si vous avez un laboratoire, enregistrer son contrat et ses rapports.",
      href: `/haccp/laboratoire${q}`,
      cta: "Ajouter le laboratoire",
    });
  } else if (i.lab.late) {
    gaps.push({
      id: "autocontroles-labo",
      domain: "autocontroles",
      severity: "conseil",
      title: "Passage du laboratoire en retard",
      why: "Les prélèvements doivent suivre la fréquence du contrat.",
      todo: "Relancer le laboratoire.",
      href: `/haccp/laboratoire${q}`,
      cta: "Voir le laboratoire",
    });
  } else if (i.lab.contract && i.lab.contractExpired) {
    gaps.push({
      id: "autocontroles-labo",
      domain: "autocontroles",
      severity: "conseil",
      title: "Le contrat du laboratoire est terminé",
      why: "Sans contrat en cours, plus aucun prélèvement n'est prévu.",
      todo: "Renouveler le contrat et l'enregistrer.",
      href: `/haccp/laboratoire${q}`,
      cta: "Mettre à jour le contrat",
    });
  } else if (!i.lab.visits12m) {
    gaps.push({
      id: "autocontroles-labo",
      domain: "autocontroles",
      severity: "conseil",
      title: "Aucune analyse de laboratoire sur les 12 derniers mois",
      why: "Un contrat sans analyse ne prouve pas que le nettoyage et les cuissons sont efficaces.",
      todo: "Demander un premier passage au laboratoire, puis noter le résultat.",
      href: `/haccp/laboratoire${q}`,
      cta: "Voir le laboratoire",
    });
  } else ok.push({ id: "autocontroles-labo", domain: "autocontroles", title: "Analyses de laboratoire à jour" });
}
