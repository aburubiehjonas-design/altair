import { seulementPeriode } from "../periode";
import { quand, avec, jours, METIER, ARTICLE } from "./mots";
import { relireFroid } from "./froid";
import { chargePayee } from "./charge-payee";

/** L'embauche, la TVA, les offerts, l'ouverture d'un service et les tables réservées. */
function embaucheEtSalle(texte: string): string | null {
  // « Est-ce que je gagne assez pour embaucher un cuisinier ? »
  if (
    /(?<= |^)(?:gagne|ai|a|avons|rentre) (?:assez|les moyens)(?= ).*(?<= )(?:embauch\w*|recrut\w*|prendre quelqu un)(?= |$)/.test(
      texte,
    )
  )
    return "est ce que je peux embaucher quelqu un";
  // « Combien d'heures de ménage par semaine ? » : une tâche, et non la durée légale du travail.
  if (/^combien d heures de (?:menage|nettoyage|plonge|mise en place|preparation|vaisselle)(?= |$)/.test(texte))
    return "heures passees par tache";
  // « Quel pourcentage de TVA sur la bière ? » : le taux, et non la TVA encaissée.
  const taux =
    /^(?:c est quoi |quel(?:le)? (?:est |pourcentage de |pourcentage |taux de |taux )?|combien (?:de |en )?)(?:la |le )?(?:taux de )?tva (?:pour|sur) (?:la |le |les |l |un |une |du |des )?(\w+(?: \w+)?)$/.exec(
      texte,
    )?.[1];
  if (taux && !/(?<= |^)(?:mois|semaine|ventes?|achats?|factures?|jour|annee|an)(?= |$)/.test(taux))
    return `taux de tva sur ${/^(?:bieres?|vins?|cocktails?|champagne|whisky|rhum|digestifs?|aperitifs?|spiritueux|alcools?)(?= |$)/.test(taux) ? "l alcool" : taux}`;
  // « Qui travaille le plus le week-end ? » : les heures faites, et non les horaires à venir.
  if (/^qui (?:travaille|bosse) le (plus|moins)(?= |$)/.test(texte))
    return `qui a fait le ${/^qui \w+ le (plus|moins)/.exec(texte)![1]} d heures ${texte.replace(/^qui \w+ le (?:plus|moins) ?/, "")}`.trim();
  // « Le client de 20 h vient avec combien de personnes ? » : la réservation de ce soir.
  if (
    /(?<= |^)(?:clients?|table|reservation|resa) (?:de |d |a )(\d{1,2}) ?h(?:\d\d|eures?)?(?= |$)/.test(texte) &&
    /(?<= |^)combien(?= |$)/.test(texte) &&
    !/(?<= |^)(?:addition|depense\w*|paye\w*|ca|ventes?)(?= |$)/.test(texte)
  )
    return `reservations ${/(?<= )(?:hier|demain|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche))(?= |$)/.exec(texte)?.[0] ?? "ce soir"}`;
  // « Imprime le planning » : ALTAIR n'imprime pas à votre place, il montre comment faire.
  if (/^(?:imprime\w*|sors|sort) (?:moi )?(?:le |mon |les )?plannings?(?= |$)/.test(texte))
    return "comment imprimer le planning";
  // « Un avis négatif est arrivé cette semaine ? » : des avis, et non des livraisons.
  if (/(?<= |^)(?:avis|commentaires?) (?:\w+ ){0,2}?(?:est|sont) (?:arrivee?s?|tombee?s?)(?= |$)/.test(texte))
    return texte.replace(/(?<= |^)(?:est|sont) (?:arrivee?s?|tombee?s?)(?= |$)/, "recu");
  // « Combien de cafés j'ai offerts ? », « on perd combien avec les gratuits ? » : les offerts de la caisse.
  if (
    /(?<= |^)(?:offerts?|offertes?|gratuits?|gratuites?|on offre|j offre)(?= |$)/.test(texte) &&
    /(?<= |^)(?:combien|les produits|les plats|perd|coute\w*)(?= |$)/.test(texte) &&
    !/(?<= |^)(?:livraison|altair|abonnement|clients?|remise)(?= |$)/.test(texte)
  )
    return `combien d offerts ${quand(texte)}`.trim();
  // « Y a-t-il des shifts sans personne la semaine prochaine ? »
  const vacant =
    /(?<= |^)(?:shifts?|horaires?|services?|postes?|creneaux?) (?:(?:sont|encore) )?(?:sans personne|non attribuee?s?|pas attribuee?s?|vides?|libres?)(?: (.+))?$/.exec(
      texte,
    );
  if (vacant) return `shifts a pourvoir ${vacant[1] ?? ""}`.trim();
  // « Qui peut faire l'ouverture samedi ? » : ceux qui commencent ce jour-là, et non la liste des tâches.
  const ouverture =
    /^qui (?:est ce qui )?(?:peut |va |doit )?(?:faire|fait|assure|assurer|s occupe de|prend) (?:l |la )(ouverture|fermeture)(?: (.+))?$/.exec(
      texte,
    );
  if (ouverture)
    return `qui ${ouverture[1] === "ouverture" ? "commence en premier" : "finit en dernier"} ${ouverture[2] ?? "aujourd hui"}`;
  // « Le resto est plein vendredi ? » : les tables réservées ce jour-là, et non les couverts du vendredi passé.
  const plein =
    /^(?:est ce que |est ce qu )?(?:le |mon |notre )?(?:resto|restaurant|service|on|la salle)(?: du (?:midi|soir))? est (?:deja |presque )?(?:pleine?|complete?|remplie?) (?:pour |ce )?(?!(?:de|d|a|en|le|comme|quand|chaque|tous) )(\w+(?: (?:prochain|soir|midi|matin|prochaine)){0,2})$/.exec(
      texte,
    )?.[1];
  if (plein && seulementPeriode(plein.replace(/(?<= |^)(?:soir|midi|matin)(?= |$)/g, "").trim()))
    return `reservations ${plein}`;
  // « Je peux donner sa semaine à Yanis en janvier ? » : qui est déjà absent, avant de dire oui.
  const conge =
    /^(?:est ce que )?(?:je peux|on peut|puis je) (?:donner|accorder|accepter|valider) (?:sa |une |la |ses |les |des )(?:semaine|conges|vacances|jours)(?: de (?:conges|vacances))? (?:a|de|d) \w+ (?:en |pour |du |la |le )?(.+)$/.exec(
      texte,
    )?.[1];
  if (conge) return `qui est en conges ${conge}`;

  // « Est-ce que le midi marche mieux que le soir en ce moment ? », « que disent les clients en ce moment ? » : une
  // tendance, et non la journée qui commence.
  if (
    / (?:en ce moment|ces temps ci)$/.test(texte) &&
    /(?<= |^)(?:mieux|bien|mal|disent|pensent|avis|plus|moins)(?= |$)/.test(texte) &&
    /(?<= |^)(?:midis?|soirs?|clients|avis|vend\w*|marche\w*|part(?:ent)?)(?= |$)/.test(texte)
  )
    return texte.replace(/ (?:en ce moment|ces temps ci)$/, "");

  const froid = relireFroid(texte);
  if (froid) return froid;
  return null;
}

/** Les pertes, les livraisons attendues, le ménage et la paie d'un poste. */
function pertesEtPaie(texte: string): string | null {
  // « Et si je perds 10 % de mes ventes »
  const perte =
    /^(?:et )?si (?:je |on |nous )(perds?|perd|gagne) (\d{1,2}(?:,\d+)? ?(?:%|pour ?cents?)) (?:de |d )(?:mes |mon )?(?:ventes?|clients?|ca|chiffre(?: d affaires)?|couverts?)$/.exec(
      texte,
    );
  if (perte) return `si je vends ${perte[2]} de ${perte[1]!.startsWith("perd") ? "moins" : "plus"}`;

  // « Commande en attente de livraison » : une liste demandée, et non l'ordre de commander.
  if (
    /^(?:mes |les |quelles? )?(?:commandes?|livraisons?) (?:sont )?(?:en attente|en cours|attendues?|pas arrivees?)(?: de livraison| de reception)?$/.test(
      texte,
    )
  )
    return "mes commandes pas encore recues";

  // « Nettoyage fait hier soir ? », « le ménage a été fait ? »
  if (
    /^(?:est ce que )?(?:le |mon )?(?:nettoyage|menage) (?:(?:d hier(?: soir)?|du jour|du matin|du soir) )?(?:(?:a|a bien|est|est bien) (?:ete )?)?(?:bien )?(?:fait|ok|valide|termine)(?= |$)/.test(
      texte,
    )
  )
    return `la cuisine a ete nettoyee ${jours(texte)}`.trim();

  // « Combien je paie Metro », « combien je paie la boucherie par mois » : un fournisseur, et non les salaires.
  const paie =
    /^combien (?:je |on |nous )(?:paie|paye|payons|verse|donne)s? (?:a |chez |au )?(?:la |le |l |mon |ma )?(metro|transgourmet|sysco|pomona|passion froid|brake|promocash|episaveurs|terreazur|boucherie|boucher|poissonnerie|poissonnier|primeur|maraicher|boulangerie|boulanger|cremerie|brasseur|caviste)(?= |$)/.exec(
      texte,
    )?.[1];
  if (paie)
    return `combien j ai depense chez ${paie} ${/par mois|chaque mois/.test(texte) ? "le mois dernier" : quand(texte)}`.trim();

  // « J'ai besoin de combien de cuisiniers demain »
  const besoin =
    /^(?:j ai|on a) besoin de combien de (cuisiniers?|serveurs?|serveuses?|personnes?|monde)(?= |$)(.*)$/.exec(texte);
  if (besoin) return `combien de ${besoin[1]} il faut${besoin[2]}`;

  // « Combien je paie mon cuisinier », « combien coûte le barman par mois » : un poste, et non un produit acheté.
  const cout = new RegExp(
    `^(?:combien (?:me |nous |ca me )?(?:coute(?:nt)?|revien(?:t|nent)) |combien (?:je |on |nous )(?:paie|paye|payons|depense)(?:s|nt)? (?:pour |en )?|(?:ca |cela )?(?:me |nous )?coute(?:nt)? combien )${ARTICLE}(${METIER})(?= |$)(?!.* (?:smic|heures?|jour|jours)(?= |$))`,
  ).exec(texte)?.[1];
  // « Combien coûte un apprenti ? » : sa rémunération a ses propres règles.
  if (cout && /^(?:apprenti|alternant)/.test(cout)) return null;
  // « Combien je paie mon cuisinier » : une seule personne, dont la paie n'est jamais donnée ici.
  if (cout && /s$|^plonge$/.test(cout) === false && /(?<= |^)(?:mon|ma|notre) /.test(texte))
    return `combien gagne mon ${cout}`;
  if (cout)
    return /s$|^plonge$/.test(cout) && cout !== "commis"
      ? avec("masse salariale", texte)
      : "combien coute un serveur par mois";
  if (
    new RegExp(`^${ARTICLE}(?:cout|salaires?|paies?) ${ARTICLE}(?:de |de l )?${METIER}(?= |$)`).test(texte) &&
    /s(?= |$)/.test(texte.split(" ").find((m) => new RegExp(`^${METIER}$`).test(m)) ?? "")
  )
    return avec("masse salariale", texte);

  // « Combien me coûte ma cuisine en personnel »
  const lieu =
    /^combien (?:me |nous )?coute (?:la |ma |le |mon )?(cuisine|salle|bar) en (?:personnel|salaires?)(?= |$)/.exec(
      texte,
    )?.[1];
  if (lieu) return avec(`cout du personnel en ${lieu}`, texte);

  // « Mon assurance est payée ce mois-ci ? » : la charge, avec la limite dite (`direPaiement`).
  const paye = chargePayee(texte);
  if (paye)
    return paye.startsWith("salaire")
      ? avec("masse salariale", texte)
      : `charge ${paye} ${quand(texte) || "le mois dernier"}`;

  // « Les fiches de paie sont prêtes ? »
  if (/^(?:est ce que )?(?:les |mes )?(?:fiches?|bulletins?) de paies? (?:sont|est|ont ete) \w+$/.test(texte))
    return "bulletins de paie";

  // « Le chiffre baisse pourquoi » : la même question que « pourquoi le chiffre baisse ».
  const pourquoi =
    /^((?:le |mon |mes |les )?(?:ca|chiffre(?: d affaires)?|ventes) (?:baisse|chute|recule|diminue|monte|augmente)(?:nt)?) pourquoi$/.exec(
      texte,
    )?.[1];
  return pourquoi ? `pourquoi ${pourquoi}` : null;
}

/** L'embauche, la TVA, les offerts, l'ouverture d'un service et la paie d'un poste. La première règle reconnue répond. */
export function lecture9(texte: string): string | null {
  return embaucheEtSalle(texte) ?? pertesEtPaie(texte);
}
