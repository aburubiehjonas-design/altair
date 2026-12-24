/**
 * Visite blanche HACCP (v0.384) : auto-contrôle comme le ferait un inspecteur de la DDPP, calculé uniquement à partir
 * des enregistrements et du paramétrage HACCP de l'établissement. Aucune IA, aucun service payant.
 *
 * Le niveau reprend les quatre niveaux publics d'Alim'confiance (Très satisfaisant, Satisfaisant, À améliorer,
 * À corriger de manière urgente). C'est une ESTIMATION d'auto-contrôle : elle ne remplace ni ne prédit la note
 * officielle, qui dépend de ce que l'inspecteur voit sur place (locaux, tenues, gestes, produits).
 *
 * Règle de lecture, celle d'un formateur d'hygiène :
 * - « urgent » : un risque pour le client aujourd'hui (produit périmé en cuisine, refroidissement raté, nuisibles actifs,
 *   aucun suivi du froid) ;
 * - « majeur » : un point qu'un inspecteur relèverait par écrit (enregistrements manquants, pas de plan de nettoyage,
 *   anomalie restée sans action corrective, pas de lutte contre les nuisibles) ;
 * - « mineur » : à reprendre, sans danger immédiat ;
 * - « conseil » : une bonne pratique, sans effet sur le niveau.
 */

export type VisiteLevel = "tres_satisfaisant" | "satisfaisant" | "a_ameliorer" | "a_corriger_urgence";
export type GapSeverity = "urgent" | "majeur" | "mineur" | "conseil";
export type VisiteDomain =
  "froid" | "reception" | "nettoyage" | "tracabilite" | "cuisson" | "nuisibles" | "autocontroles";

export const LEVELS: readonly { code: VisiteLevel; label: string; hint: string }[] = [
  { code: "tres_satisfaisant", label: "Très satisfaisant", hint: "Rien à reprendre." },
  { code: "satisfaisant", label: "Satisfaisant", hint: "Quelques détails." },
  { code: "a_ameliorer", label: "À améliorer", hint: "Des points à corriger." },
  { code: "a_corriger_urgence", label: "À corriger d'urgence", hint: "À traiter avant le prochain service." },
];

export const DOMAINS: Record<VisiteDomain, string> = {
  froid: "Chaîne du froid",
  reception: "Réception des marchandises",
  nettoyage: "Nettoyage et désinfection",
  tracabilite: "Traçabilité et dates limites",
  cuisson: "Cuisson, refroidissement et huiles",
  nuisibles: "Lutte contre les nuisibles",
  autocontroles: "Autocontrôles et actions correctives",
};

/** Fait sur attendu, sur les jours ouverts de la période (aujourd'hui exclu : la journée n'est pas finie). */
export type Completion = { done: number; expected: number; missedDays: number };

export type VisiteInput = {
  windowDays: number;
  /** Équipements froids suivis (frigos, chambres froides, congélateurs). */
  equipment: number;
  temperatures: Completion;
  /** null : aucune livraison attendue d'après les commandes, on juge alors sur le dernier contrôle. */
  receptionsExpected: Completion | null;
  receptionsTotal: number;
  receptionLastDays: number | null;
  cleaningTasks: number;
  cleaning: Completion;
  checklistTemplates: number;
  checklists: Completion;
  fryers: number;
  /** Friteuse contrôlée depuis le plus longtemps ; null si une friteuse n'a jamais été contrôlée. */
  oilLastDays: number | null;
  /** Son nom, s'il y a plusieurs friteuses. */
  oilFryer?: string | null;
  traceLastDays: number | null;
  /** Entamés ou préparations dont la DLC est dépassée et qui sont peut-être encore en cuisine. */
  openedExpired: number;
  coolingLate: number;
  productTempsInProgress: number;
  correctiveOpen: number;
  correctiveOldestDays: number | null;
  pest: {
    contract: boolean;
    contractExpired: boolean;
    late: boolean;
    /** Au moins un passage au registre (24 mois). */
    visited: boolean;
    /** Une date de prochain passage est connue (fréquence et départ renseignés). */
    scheduled: boolean;
    /** Activité au dernier passage ; null si personne ne l'a renseignée. */
    lastActivity: string | null;
  };
  /** nonConform12m : analyses non conformes de l'année qu'aucune analyse conforme n'a suivies. */
  lab: { contract: boolean; late: boolean; nonConform12m: number };
};

export type VisiteGap = {
  id: string;
  domain: VisiteDomain;
  severity: GapSeverity;
  /** Ce qui ne va pas, en une phrase simple. */
  title: string;
  /** Pourquoi l'inspecteur le relève. */
  why: string;
  /** Ce que l'équipe fait, concrètement. */
  todo: string;
  href: string;
  cta: string;
};
export type VisiteOk = { id: string; domain: VisiteDomain; title: string };
export type VisiteResult = { level: VisiteLevel; gaps: VisiteGap[]; ok: VisiteOk[]; checked: number };

const SEVERITY_ORDER: Record<GapSeverity, number> = { urgent: 0, majeur: 1, mineur: 2, conseil: 3 };
export const severityLabel: Record<GapSeverity, string> = {
  urgent: "Urgent",
  majeur: "Important",
  mineur: "À reprendre",
  conseil: "Conseil",
};

const pct = (c: Completion) => (c.expected ? Math.floor((Math.min(c.done, c.expected) * 100) / c.expected) : 100);
const days = (n: number) => `${n} jour${n > 1 ? "s" : ""}`;

/** Niveau d'après l'écart le plus grave (les conseils ne comptent pas). */
export function levelOf(gaps: readonly Pick<VisiteGap, "severity">[]): VisiteLevel {
  if (gaps.some((g) => g.severity === "urgent")) return "a_corriger_urgence";
  if (gaps.some((g) => g.severity === "majeur")) return "a_ameliorer";
  if (gaps.some((g) => g.severity === "mineur")) return "satisfaisant";
  return "tres_satisfaisant";
}

/** Un registre régulier : moins de 80 % fait = majeur, moins de 95 % = mineur. */
function completionGap(
  c: Completion,
  base: Omit<VisiteGap, "severity" | "title"> & { what: string },
  window: number,
): VisiteGap | null {
  if (!c.expected) return null;
  const p = pct(c);
  if (p >= 95) return null;
  const { what, ...rest } = base;
  return {
    ...rest,
    severity: p < 80 ? "majeur" : "mineur",
    title: `${what} : ${p} % fait sur ${window} jours (${c.missedDays ? `${days(c.missedDays)} avec un oubli` : "quelques oublis"})`,
  };
}

export function visiteBlanche(i: VisiteInput, q = ""): VisiteResult {
  const gaps: VisiteGap[] = [];
  const ok: VisiteOk[] = [];
  const W = i.windowDays;
  const equipments = `${i.equipment} équipement${i.equipment > 1 ? "s" : ""}`;
  const fryer = i.oilFryer ? ` (${i.oilFryer})` : "";
  const check = (gap: VisiteGap | null, good: VisiteOk | null) => {
    if (gap) gaps.push(gap);
    else if (good) ok.push(good);
  };

  /* Chaîne du froid */
  if (i.equipment === 0) {
    check(
      {
        id: "froid-equipements",
        domain: "froid",
        severity: "urgent",
        title: "Aucun frigo ni congélateur n'est suivi",
        why: "Sans relevé de température, rien ne prouve que la chaîne du froid est tenue : c'est le premier registre demandé.",
        todo: "Ajouter chaque frigo, chambre froide et congélateur avec sa plage de température.",
        href: `/haccp/equipements${q}`,
        cta: "Ajouter les équipements",
      },
      null,
    );
  } else {
    check(
      completionGap(
        i.temperatures,
        {
          id: "froid-releves",
          domain: "froid",
          what: "Relevés de température",
          why: "Un relevé manquant, c'est un jour où l'on ne peut pas prouver que les produits étaient au froid.",
          todo: "Faire les relevés à chaque ouverture et fermeture, même les jours chargés.",
          href: `/haccp/releves${q}`,
          cta: "Faire les relevés",
        },
        W,
      ),
      {
        id: "froid-releves",
        domain: "froid",
        // C01-113 : sans aucun jour à juger, « 100 % » serait inventé.
        title: i.temperatures.expected
          ? `Relevés de température tenus (${pct(i.temperatures)} %, ${equipments})`
          : `${equipments} en place, pas encore de jour complet à juger`,
      },
    );
  }

  /* Cuisson, refroidissement, huiles */
  check(
    i.coolingLate > 0
      ? {
          id: "cuisson-refroidissement",
          domain: "cuisson",
          severity: "urgent",
          title: `${i.coolingLate} refroidissement${i.coolingLate > 1 ? "s" : ""} au-delà du délai`,
          why: "Un plat qui reste trop longtemps entre 63 °C et 10 °C laisse les bactéries se multiplier.",
          todo: "Prendre la température tout de suite : si le délai est dépassé, jeter le produit et le noter.",
          href: `/haccp/refroidissement${q}`,
          cta: "Voir les refroidissements",
        }
      : null,
    { id: "cuisson-refroidissement", domain: "cuisson", title: "Aucun refroidissement hors délai en cours" },
  );
  if (i.productTempsInProgress > 0)
    gaps.push({
      id: "cuisson-produit",
      domain: "cuisson",
      severity: "mineur",
      title: `${i.productTempsInProgress} contrôle${i.productTempsInProgress > 1 ? "s" : ""} de température produit pas terminé${i.productTempsInProgress > 1 ? "s" : ""}`,
      why: "Un contrôle commencé sans température de fin ne prouve rien.",
      todo: "Noter la température de fin, ou annuler le contrôle s'il a été lancé par erreur.",
      href: `/haccp/temperatures-produit${q}`,
      cta: "Terminer les contrôles",
    });
  if (i.fryers > 0) {
    check(
      i.oilLastDays === null || i.oilLastDays > 14
        ? {
            id: "cuisson-huiles",
            domain: "cuisson",
            severity: "majeur",
            title:
              i.oilLastDays === null
                ? `Aucun contrôle d'huile de friture enregistré${fryer}`
                : `Dernier contrôle d'huile il y a ${days(i.oilLastDays)}${fryer}`,
            why: "Une huile trop utilisée devient toxique (composés polaires au-delà de 25 %) : l'inspecteur demande la preuve des contrôles.",
            todo: "Tester l'huile de chaque friteuse avec la bandelette ou le testeur et noter le résultat.",
            href: `/haccp/huiles${q}`,
            cta: "Contrôler les huiles",
          }
        : i.oilLastDays > 7
          ? {
              id: "cuisson-huiles",
              domain: "cuisson",
              severity: "mineur",
              title: `Dernier contrôle d'huile il y a ${days(i.oilLastDays)}${fryer}`,
              why: "Un contrôle par semaine au moins montre que les huiles sont suivies.",
              todo: "Tester l'huile de chaque friteuse et noter le résultat.",
              href: `/haccp/huiles${q}`,
              cta: "Contrôler les huiles",
            }
          : null,
      { id: "cuisson-huiles", domain: "cuisson", title: "Huiles de friture contrôlées cette semaine" },
    );
  }

  /* Traçabilité et dates limites */
  check(
    i.openedExpired > 0
      ? {
          id: "tracabilite-dlc",
          domain: "tracabilite",
          severity: "urgent",
          title: `${i.openedExpired} produit${i.openedExpired > 1 ? "s" : ""} entamé${i.openedExpired > 1 ? "s" : ""} ou préparation${i.openedExpired > 1 ? "s" : ""} à DLC dépassée`,
          why: "Un produit périmé en cuisine est la première chose saisie et détruite lors d'un contrôle.",
          todo: "Vérifier les frigos maintenant : jeter les produits périmés et annuler leur étiquette s'ils ont déjà été jetés.",
          href: `/haccp/tracabilite${q}`,
          cta: "Voir les produits",
        }
      : null,
    { id: "tracabilite-dlc", domain: "tracabilite", title: "Aucun produit entamé à DLC dépassée signalé" },
  );
  check(
    i.traceLastDays === null || i.traceLastDays > 30
      ? {
          id: "tracabilite-etiquettes",
          domain: "tracabilite",
          severity: "majeur",
          title:
            i.traceLastDays === null
              ? "Aucune étiquette de traçabilité enregistrée"
              : `Aucune étiquette photographiée depuis ${days(i.traceLastDays)}`,
          why: "En cas d'intoxication ou de rappel, il faut retrouver le lot et le fournisseur de chaque produit utilisé.",
          todo: "Prendre en photo l'étiquette de chaque produit au moment où on l'ouvre.",
          href: `/haccp/tracabilite${q}`,
          cta: "Photographier une étiquette",
        }
      : i.traceLastDays > 7
        ? {
            id: "tracabilite-etiquettes",
            domain: "tracabilite",
            severity: "mineur",
            title: `Dernière étiquette photographiée il y a ${days(i.traceLastDays)}`,
            why: "La traçabilité se tient au fil de l'eau, pas seulement de temps en temps.",
            todo: "Photographier les étiquettes des produits ouverts cette semaine.",
            href: `/haccp/tracabilite${q}`,
            cta: "Photographier une étiquette",
          }
        : null,
    {
      id: "tracabilite-etiquettes",
      domain: "tracabilite",
      title: "Étiquettes de traçabilité enregistrées cette semaine",
    },
  );

  /* Réception */
  if (i.receptionsExpected && i.receptionsExpected.expected > 0) {
    check(
      completionGap(
        i.receptionsExpected,
        {
          id: "reception-controles",
          domain: "reception",
          what: "Contrôles à réception des livraisons commandées",
          why: "Chaque livraison doit être contrôlée (température, emballage, date) avant d'entrer en chambre froide.",
          todo: "Faire le contrôle à réception dès que le livreur arrive, avant de ranger.",
          href: `/haccp/receptions/nouvelle${q}`,
          cta: "Contrôler une livraison",
        },
        W,
      ),
      {
        id: "reception-controles",
        domain: "reception",
        title: `Livraisons contrôlées à réception (${pct(i.receptionsExpected)} %)`,
      },
    );
  } else {
    check(
      i.receptionLastDays === null || i.receptionLastDays > 30
        ? {
            id: "reception-controles",
            domain: "reception",
            severity: "majeur",
            title:
              i.receptionsTotal === 0
                ? "Aucun contrôle à réception enregistré"
                : `Aucun contrôle à réception depuis ${days(i.receptionLastDays!)}`,
            why: "Chaque livraison doit être contrôlée (température, emballage, date) avant d'entrer en chambre froide.",
            todo: "Faire le contrôle à réception à chaque livraison, avant de ranger.",
            href: `/haccp/receptions/nouvelle${q}`,
            cta: "Contrôler une livraison",
          }
        : i.receptionLastDays > 7
          ? {
              id: "reception-controles",
              domain: "reception",
              severity: "mineur",
              title: `Dernier contrôle à réception il y a ${days(i.receptionLastDays)}`,
              why: "Les livraisons de la semaine doivent toutes avoir leur contrôle.",
              todo: "Contrôler chaque livraison avant de ranger.",
              href: `/haccp/receptions/nouvelle${q}`,
              cta: "Contrôler une livraison",
            }
          : null,
      { id: "reception-controles", domain: "reception", title: "Livraisons contrôlées à réception cette semaine" },
    );
  }

  /* Nettoyage */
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
      completionGap(
        i.cleaning,
        {
          id: "nettoyage-fait",
          domain: "nettoyage",
          what: "Nettoyage quotidien",
          why: "Un poste de nettoyage non coché, c'est un nettoyage qu'on ne peut pas prouver.",
          todo: "Cocher chaque poste juste après l'avoir fait.",
          href: `/haccp/nettoyage${q}`,
          cta: "Cocher le nettoyage",
        },
        W,
      ),
      {
        id: "nettoyage-fait",
        domain: "nettoyage",
        title: i.cleaning.expected
          ? `Plan de nettoyage suivi (${pct(i.cleaning)} %)`
          : "Plan de nettoyage en place, pas encore de jour complet à juger",
      },
    );
  }

  /* Nuisibles */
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

  /* Autocontrôles et actions correctives */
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
      completionGap(
        i.checklists,
        {
          id: "autocontroles-listes",
          domain: "autocontroles",
          what: "Listes de contrôle",
          why: "Les listes d'ouverture et de fermeture prouvent que les vérifications sont faites chaque jour.",
          todo: "Remplir la liste à chaque ouverture et fermeture.",
          href: `/haccp/checklists${q}`,
          cta: "Remplir une liste",
        },
        W,
      ),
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
  } else if (!i.lab.contract) {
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
  } else ok.push({ id: "autocontroles-labo", domain: "autocontroles", title: "Analyses de laboratoire à jour" });

  gaps.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
  return { level: levelOf(gaps), gaps, ok, checked: gaps.length + ok.length };
}
