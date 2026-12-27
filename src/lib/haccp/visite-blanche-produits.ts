/** Visite blanche HACCP : ce qui touche les produits (froid, cuisson, traçabilité, réception). */
import { activeDays, pct, completionGap, type Visite } from "./visite-blanche-commun";

/** Chaîne du froid. */
export function chaineDuFroid(v: Visite): void {
  const { i, q, equipments, check } = v;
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
      completionGap(i.temperatures, {
        id: "froid-releves",
        domain: "froid",
        what: "Relevés de température",
        why: "Un relevé manquant, c'est un jour où l'on ne peut pas prouver que les produits étaient au froid.",
        todo: "Faire les relevés à chaque ouverture et fermeture, même les jours chargés.",
        href: `/haccp/releves${q}`,
        cta: "Faire les relevés",
      }),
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
}

/** Thermomètres : un relevé fait avec un thermomètre faux ne prouve rien (C01-350). */
export function thermometres(v: Visite): void {
  const { i, q, check } = v;
  const { total, unreliable, due } = i.thermometers;
  const base = { id: "froid-thermometres", domain: "froid", href: `/haccp/thermometres${q}` } as const;
  const s = (n: number) => (n > 1 ? "s" : "");
  check(
    unreliable > 0
      ? {
          ...base,
          severity: "majeur",
          title: `${unreliable} thermomètre${s(unreliable)} non fiable${s(unreliable)} encore en service`,
          why: "Avec un thermomètre faux, les relevés de température ne prouvent plus rien.",
          todo: "Le remplacer, ou le recaler puis le vérifier à nouveau dans la glace fondante.",
          cta: "Voir les thermomètres",
        }
      : due > 0
        ? {
            ...base,
            severity: "mineur",
            title: `${due} thermomètre${s(due)} à vérifier`,
            why: "Une vérification par mois montre que les relevés sont justes.",
            todo: "Plonger la sonde dans la glace fondante et noter la valeur lue.",
            cta: "Vérifier les thermomètres",
          }
        : total === 0
          ? {
              ...base,
              severity: "conseil",
              title: "Aucun thermomètre enregistré",
              why: "L'inspecteur peut demander comment vous vérifiez que vos thermomètres sont justes.",
              todo: "Ajouter le thermomètre de la cuisine, puis le vérifier une fois par mois.",
              cta: "Ajouter un thermomètre",
            }
          : null,
    { id: base.id, domain: base.domain, title: "Thermomètres vérifiés dans le mois" },
  );
}

/** Cuisson, refroidissement, huiles. */
export function cuisson(v: Visite): void {
  const { i, q, fryer, gaps, check } = v;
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
  if (i.coolingToEnd > 0)
    gaps.push({
      id: "cuisson-refroidissement-fin",
      domain: "cuisson",
      severity: "mineur",
      title: `${i.coolingToEnd} refroidissement${i.coolingToEnd > 1 ? "s" : ""} sans mesure de fin`,
      why: "Le produit est passé sous la cible à temps, mais le contrôle n'est pas terminé.",
      todo: "Noter la température de fin et terminer le refroidissement.",
      href: `/haccp/refroidissement${q}`,
      cta: "Terminer les refroidissements",
    });
  if (i.productTempsLate > 0)
    gaps.push({
      id: "cuisson-produit",
      domain: "cuisson",
      severity: "mineur",
      title: `${i.productTempsLate} contrôle${i.productTempsLate > 1 ? "s" : ""} de température produit pas terminé${i.productTempsLate > 1 ? "s" : ""}`,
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
                : `Dernier contrôle d'huile il y a ${activeDays(i, i.oilLastDays)}${fryer}`,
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
              title: `Dernier contrôle d'huile il y a ${activeDays(i, i.oilLastDays)}${fryer}`,
              why: "Un contrôle par semaine au moins montre que les huiles sont suivies.",
              todo: "Tester l'huile de chaque friteuse et noter le résultat.",
              href: `/haccp/huiles${q}`,
              cta: "Contrôler les huiles",
            }
          : null,
      { id: "cuisson-huiles", domain: "cuisson", title: "Huiles de friture contrôlées cette semaine" },
    );
  }
}

/** Traçabilité et dates limites. */
export function tracabilite(v: Visite): void {
  const { i, q, check } = v;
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
              : `Aucune étiquette photographiée depuis ${activeDays(i, i.traceLastDays)}`,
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
            title: `Dernière étiquette photographiée il y a ${activeDays(i, i.traceLastDays)}`,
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
}

/** Réception. */
export function reception(v: Visite): void {
  const { i, q, check } = v;
  if (i.receptionsExpected && i.receptionsExpected.expected > 0) {
    check(
      completionGap(i.receptionsExpected, {
        id: "reception-controles",
        domain: "reception",
        what: "Contrôles à réception des livraisons commandées",
        why: "Chaque livraison doit être contrôlée (température, emballage, date) avant d'entrer en chambre froide.",
        todo: "Faire le contrôle à réception dès que le livreur arrive, avant de ranger.",
        href: `/haccp/receptions/nouvelle${q}`,
        cta: "Contrôler une livraison",
      }),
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
                : `Aucun contrôle à réception depuis ${activeDays(i, i.receptionLastDays!)}`,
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
              title: `Dernier contrôle à réception il y a ${activeDays(i, i.receptionLastDays)}`,
              why: "Les livraisons de la semaine doivent toutes avoir leur contrôle.",
              todo: "Contrôler chaque livraison avant de ranger.",
              href: `/haccp/receptions/nouvelle${q}`,
              cta: "Contrôler une livraison",
            }
          : null,
      { id: "reception-controles", domain: "reception", title: "Livraisons contrôlées à réception cette semaine" },
    );
  }
}
