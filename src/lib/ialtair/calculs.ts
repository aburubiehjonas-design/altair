/**
 * Questions d'IA.LTAIR qui demandent un calcul et non un total : « combien de jours au-dessus de 9 000 € », « semaine par
 * semaine », « il me manque combien pour faire 200 000 ». Sans cette lecture, le total du mois répondrait à la place.
 */
import { addDaysIso } from "@/lib/reports/period";
import { NOMBRE, borneEcrite, ici, montant } from "./bornes";
import { lirePeriode, MOTS_DE_PERIODE, type PeriodeLue } from "./periode";
import { mesureDemande, phraseDeLaMesure, sansMotsDeLaMesure, suiteDeLaMesure, type Mesure } from "./mesures";
import { phraseDuSeuil, sansMotsDuSeuil, seuilDemande, suiteDuSeuil, type Seuil } from "./seuils";

/** « Combien de samedis au-dessus de 8 000 € », « les semaines entre 30 000 et 50 000 € », « le dernier jour à plus de 9 000 € ». */
export interface Limite {
  genre: "limite";
  unite: "jours" | "week ends" | "semaines" | "mois";
  mesure: "ca" | "couverts" | "ticket";
  /** Au-dessus de ce montant ; `compris` : « au moins ». */
  de?: string;
  /** En dessous de ce montant. Avec `de` : « entre … et … », bornes comprises. */
  a?: string;
  compris?: true;
  /** Seulement ces jours de la semaine (lundi = 0). */
  rangs?: readonly number[];
  /** « La dernière fois » : la plus récente d'abord. */
  derniere?: true;
}
export type Calcul =
  | Limite
  | Seuil
  | Mesure
  /** « CA hors boissons », « les ventes sans la terrasse » : le total moins cette part. */
  | { genre: "hors"; quoi: string }
  /** « Combien de burgers par semaine » : un produit, et non les ventes. */
  | { genre: "rythme"; quoi: string; par: "semaine" | "mois" }
  /** « Combien je dois vendre pour payer mon loyer ». */
  | { genre: "couvrir"; charge: string }
  /** « Le samedi le plus fort de l'année » : les samedis un par un, et non la moyenne du samedi. */
  | { genre: "palmares"; rang: number; sens: "haut" | "bas" }
  /** « Combien de tickets à plus de 100 € » : les tickets un par un. */
  | ({ genre: "tickets" } & Pick<Limite, "de" | "a" | "compris">)
  | { genre: "semaines"; mesure: "ca" | "couverts" | "ticket" | "achats"; weekEnds?: true; parMois?: true }
  | { genre: "mois"; douze?: true }
  | { genre: "postes"; sujet: "personnel" | "matiere" | "marge" }
  | { genre: "sauf"; rangs: readonly number[]; dit: string }
  | { genre: "mediane" }
  /** « C'est normal que lundi soit si bas ? » : ce lundi face aux huit lundis d'avant. */
  | { genre: "jour_habituel"; jour: string; service: "midi" | "soir" | null }
  | { genre: "duree"; cible: string }
  | { genre: "trimestres"; semestre?: true }
  | { genre: "annees" }
  | { genre: "part_jours"; rangs: readonly number[]; dit: string }
  /** `economie` : « si je baisse mon loyer de 500 € », la même somme dans l'autre sens. */
  | { genre: "financer"; montant: string; salaire: boolean; economie?: true }
  | { genre: "gagner"; cible: string; couverts: boolean; par?: "jour" | "semaine" }
  | { genre: "ticket_pour"; cible: string }
  | { genre: "couverts_a"; ticket: string; cible: string }
  /** « Quel CA pour avoir 30 % de masse salariale ? » : le même coût, sur plus de ventes. */
  | { genre: "ca_pour_part"; sujet: "personnel" | "matiere"; pct: string }
  | { genre: "plafond"; sujet: "personnel" | "matiere"; pct: string }
  | { genre: "familles"; parClient: boolean; alcool: boolean }
  | { genre: "manque"; cible: string }
  | { genre: "gain"; montant: string; sens: 1 | -1 }
  /** « Sur 1 000 € de ventes, il me reste combien ? » : la part du résultat du dernier mois fini. */
  | { genre: "reste_sur"; montant: string }
  | { genre: "unites"; nombre: string; produit: string; sens: 1 | -1; par: "jour" | "semaine" | "mois" | null }
  | { genre: "achats_par_mois" };

const SEMAINE = "lundi mardi mercredi jeudi vendredi samedi dimanche".split(" ");
const NOM_DE_JOUR = "(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)";
/** Ce qu'on compte. Un jour nommé au singulier est une date (« samedi, plus de 8 000 ? »), sauf après « le dernier ». */
const UNITE = new RegExp(
  `(?<= |^)(?:(?:combien de|nombre de|quels?|quelles?|liste des?|(?:tou(?:s|tes) )?(?:les|mes|nos)) (?:meilleure?s? )?|^|(?<derniere>(?:le |la |les |mon |ma |mes )?(?:derniere?s?) ))(?<unite>jours?|journees?|fois|semaines?|week ?ends?|mois|${NOM_DE_JOUR}s(?:(?: et| ou)?(?: les| des)? ${NOM_DE_JOUR}s)*|(?<=dernier )${NOM_DE_JOUR})(?= |$)`,
);
const DERNIERE_FOIS = ici("(?:pour )?la derniere fois");

const JOUR_JUGE = `(hier|avant hier|${NOM_DE_JOUR}|\\d{2}/\\d{2}/\\d{4})(?: derniere?)?(?: (?:au |a )?(midi|soir))?`;
const JUGE =
  "(?:(?:si|aussi|tres|trop|tellement|vraiment) )?(?:bas|basse|faible|calme|mauvais|mauvaise|haut|fort|forte|bon|creux|mou|nul|vide)";
const VENTES_DE = "(?:(?:les ventes|le ca|le chiffre(?: d affaires)?|mes ventes|mon ca|mon chiffre) (?:de |d |du )?)?";
/** Un jour précis à juger. « Un dimanche normal » ou « le lundi » désignent l'habitude elle-même, et non un jour. */
const JOUR_NORMAL = new RegExp(
  `^(?:et )?(?:(?:est ce que )?(?:c est|est ce|est il|c etait) (?:bien |vraiment )?(?:normal|bizarre|etrange|inquietant|grave) (?:que |si )?${VENTES_DE}${JOUR_JUGE}(?: (?:soit|est|etait|ait ete|a ete|soient|sont) ${JUGE})?|(?:pourquoi (?:est ce que )?)${VENTES_DE}${JOUR_JUGE}(?: (?:est|etait|a ete|sont|etaient))(?: (?:il|elles))? ${JUGE}|${VENTES_DE}${JOUR_JUGE} (?:c est|c etait|est ce|est|etait|a ete|sont|etaient)(?: (?:il|elles))?(?: (?:normal\\w*|habituel\\w*|comme d habitude|dans la moyenne|dans la norme)| un bon ${NOM_DE_JOUR}| un mauvais ${NOM_DE_JOUR})|(?:est ce que )${VENTES_DE}${JOUR_JUGE} (?:est|etait|a ete|sont|etaient) (?:normal\\w*|habituel\\w*|comme d habitude|dans la moyenne|dans la norme|un (?:bon|mauvais) ${NOM_DE_JOUR})|(?:ca |ventes |chiffre |les ventes |mes ventes |le ca |mon ca )?(?:de |du |d )?${JOUR_JUGE} par rapport (?:a (?:d habitude|l habitude|la normale|la moyenne|un ${NOM_DE_JOUR} (?:normal|habituel|moyen))|aux autres ${NOM_DE_JOUR}s))$`,
);

const HORS = ici(
  "(?:hors|sans|sauf|hormis|excepte)(?: compter)?(?: (?:la|le|les|l|mes))? (a emporter|sur place|uber eats|(?!(?:taxes?|tva|charges?|impots?|vacances|feries?|fermes?|compter|rien|remises?|offerts?|ventes?|jours?|doute|moi|toi|fiches?|recettes?|prix|familles?|categories?|que|le|la|les|week|ce|cette|erreurs?|personne)(?= |$))[a-z]{3,})",
);
const RYTHME = new RegExp(
  "(?<= |^)(?:combien|nombre|ventes?) (?:de |d |des )((?!(?:ca|ventes?|euros?|fois|chiffres?|kilos?|litres?|argent|semaines?|mois|produits?|plats? vendus|articles?|services?|recettes?)(?= |$))[a-z]{3,}(?: (?:de |du |des |d |au |aux |a la )?(?!par |vendu|je |on |nous |en |se )[a-z]+)?) (?:(?:vendue?s?|je|on|nous|vends?|vendons|en moyenne) )*par (semaine|mois)(?= |$)",
);
const COUVRIR = ici(
  "(?:payer|couvrir|rembourser|financer) (?:mon |le |la |l |mes |les |ma )?(loyers?|electricite|energie|gaz|eau|assurances?|telephone|internet|credit|emprunt|comptable|honoraires|publicite|salaires)",
);

/** « Combien de tables à plus de 200 € » : une table servie, c'est un ticket. */
const TICKETS = ici(
  "(?:combien de|nombre d|nombre de|combien d|quels?|quelles?|les|mes|liste des?) (?:tickets?|additions?|tables?)|^(?:tickets?|additions?|tables)",
);
function ticketsDemandes(texte: string): Calcul | null {
  const borne = TICKETS.test(texte) ? borneEcrite(texte) : null;
  if (!borne || borne.personnes || ici("(?:ticket|panier) moyen|resto|restaurants?|reserv\\w*").test(texte))
    return null;
  // « Tables à plus de 6 » : des personnes. Un montant s'écrit en euros ou avec deux chiffres.
  if (!/€|euros?/.test(borne.dit) && (borne.de ?? borne.a!).split(".")[0]!.length < 3) return null;
  return {
    genre: "tickets",
    ...(borne.de ? { de: borne.de } : {}),
    ...(borne.a ? { a: borne.a } : {}),
    ...(borne.compris ? { compris: true } : {}),
  };
}

const UN_JOUR = "(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)s?";
const FORT = "(?:meilleure?s?|records?|plus (?:gros(?:ses?)?|fort(?:e?s)?|bon(?:ne)?s?)|moins (?:mauvais|faibles?))";
const FAIBLE = "(?:pires?|plus (?:mauvais|faibles?|calmes?|petits?|bas)|moins (?:bons?|forts?))";
const palmaresDe = (adjectif: string) =>
  ici(
    `(?:${adjectif}) (?:(?:de |d )?(?:mes|tous les|un|des|du|le|les) )?${UN_JOUR}|(?:quels? |le |les |mon |mes |^)${UN_JOUR} (?:(?:a|ont|qui|ete|etait|est|on|fait|marche|a t il) ){0,4}(?:(?:le|les|la) )?(?:${adjectif})`,
  );
const PALMARES = [
  ["haut", palmaresDe(`${FORT}|top(?: \\d+)?|mieux`)],
  ["bas", palmaresDe(`${FAIBLE}|flop(?: \\d+)?`)],
] as const;
/** Une date précise, une comparaison ou ce qui se vend : la lecture habituelle répond. */
const PAS_UN_PALMARES = ici(
  "que|qu|ce|cet|derniers?|prochains?|sera|services?|heures?|midis?|soirs?|produits?|plats?|desserts?|vins?|boissons?|serveu\\w*|semaine|et|ou",
);
function palmaresDemande(texte: string): Calcul | null {
  if (AUTRE_SUJET.test(texte) || PAS_UN_PALMARES.test(texte.replace(/^et /, ""))) return null;
  for (const [sens, re] of PALMARES) {
    const m = re.exec(texte);
    if (m) return { genre: "palmares", rang: SEMAINE.indexOf(m[1] ?? m[2]!), sens };
  }
  return null;
}

function limiteDemandee(texte: string): Limite | null {
  // « Semaines à plus de 5 000 € le midi » : la semaine entière répondrait à la place du service.
  if (ici("tables?|reservations?|groupes?|midis?|soirs?|soirees?|dejeuners?|diners?").test(texte)) return null;
  const borne = borneEcrite(texte);
  if (!borne) return null;
  const u = UNITE.exec(texte),
    quand = ici("quand").test(texte) && ici("faite?s?|eue?s?|depasse\\w*|realise").test(texte);
  if (!u && !quand) return null;
  // Le ticket et les couverts sont des sujets à part : hors d'eux, ces mots gardent la lecture habituelle.
  const ticket = ici("(?:ticket|panier)(?: moyen)?").test(texte);
  if (AUTRE_SUJET.test(texte.replace(borne.dit, " ").replace(ici("(?:ticket|panier)(?: moyen)?"), " "))) return null;
  const mesure = borne.personnes ? "couverts" : ticket ? "ticket" : "ca";
  // « Jours à plus de 30 » : un montant de ventes s'écrit en euros, en milliers ou avec trois chiffres.
  if (mesure === "ca" && !/€|euros?/.test(borne.dit) && (borne.de ?? borne.a!).split(".")[0]!.length < 3) return null;
  const mot = u?.groups!.unite ?? "jours";
  const rangs = SEMAINE.flatMap((j, i) => (mot.includes(j) ? [i] : []));
  const derniere = !!u?.groups!.derniere || quand || DERNIERE_FOIS.test(texte);
  return {
    genre: "limite",
    unite: mot.startsWith("week")
      ? "week ends"
      : mot.startsWith("sem")
        ? "semaines"
        : mot === "mois"
          ? "mois"
          : "jours",
    mesure,
    ...(borne.de ? { de: borne.de } : {}),
    ...(borne.a ? { a: borne.a } : {}),
    ...(borne.compris ? { compris: true } : {}),
    ...(rangs.length ? { rangs } : {}),
    ...(derniere ? { derniere: true } : {}),
  };
}
/** « Plus de 8000 euros », « entre 100 et 150 couverts » : la limite, telle que la relit `borneEcrite`. */
const phraseDeLaLimite = (c: Pick<Limite, "de" | "a" | "compris"> & { mesure?: Limite["mesure"] }): string => {
  const n = (x: string) =>
    c.mesure === "couverts"
      ? `${x} couverts`
      : `${x.replace(".", ",")} euros${c.mesure === "ticket" ? " de ticket" : ""}`;
  return c.de && c.a
    ? `entre ${c.de.replace(".", ",")} et ${n(c.a)}`
    : c.de
      ? `a ${c.compris ? "au moins" : "plus de"} ${n(c.de)}`
      : `a moins de ${n(c.a!)}`;
};
/** Un autre sujet que les ventes : ces mots gardent la lecture habituelle. */
const AUTRE_SUJET = ici(
  "heures?|plannings?|equipe|personnel|salaires?|salariale|salaries?|absences?|conges?|repos|achats?|acheter?|factures?|fournisseurs?|livraisons?|commandes?|stocks?|couverts?|clients?|ticket|reservations?|haccp|temperatures?|avis|retards?|travaill\\w*|charges?|loyer|resultat|benefice|marge|matiere",
);
const SEMAINES = ici(
  "semaine (?:par|apres) semaine|(?:par|chaque) semaine|(?:quelle|meilleure|pire|plus mauvaise|plus (?:forte|faible)) semaine|semaine (?:la |le )?(?:plus|moins) (?:forte|faible|bonne|mauvaise)",
);
const ACHATS_PAR_MOIS =
  /^(?:(?:mes|les|nos|montant|total|des|de|d) )*(?:achats?|combien (?:j |on )achete)(?: (?:fournisseurs?|de marchandises))? (?:par (?:mois|trimestre|semestre)|mois par mois)(?: (?:en |de )?\d{4}| (?:de )?(?:cette|l) annee(?: derniere)?| (?:des |sur les |les )?\d+ derniers mois)?$/;
const PAR_MOIS = ici("evolu\\w*|mois (?:par|apres) mois|par mois|chaque mois");
const VENTES = ici("ca|chiffres?|ventes?|vendu\\w*|recettes?|fait");
const BOISSON = ici("boissons?|bar");
const NOURRITURE = ici("nourriture|solide|alimentaire|manger|cuisine|plats?");

const SAUF = ici(
  "(?:hors|sans|sauf|hormis|excepte)(?: compter)?(?: les?| mes)? (lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|week ?ends?)s?",
);
const PART = ici("parts?|poids|pourcentages?|proportions?|represent\\w*|contre|vs|repartition");
/** « CA alcool », « combien de boissons vendues » : une famille entière, et non le total ni un produit qui porte ce mot. */
const FAMILLE_SEULE =
  /^(?:(?:combien|quel|est|le|la|les|l|mon|mes|de|d|du|des|en|on|j ai|a|ai|fait|vendue?s?|ventes?|ca|chiffres?|d affaires|euros?|total) )*(?:boissons?|alcools?|nourriture)(?= |$)(?! (?:sans|alcoolis\w*|non|chaudes?|fraiches?|froides?))/;
const POSTES = [
  ["personnel", ici("masse salariale|cout(?:s)? (?:du |de |des )?(?:personnel|main d oeuvre|salaires?)|salaires?")],
  ["matiere", ici("(?:couts?|ratio) (?:de |des |la )*(?:matieres?|marchandises)|food cost")],
  ["marge", ici("marges?(?: brutes?)?")],
] as const;

/** Une période d'au moins un mois et demi : la seule qu'on puisse découper en mois. */
const longue = (p: PeriodeLue | null): boolean => !!p && addDaysIso(p.period.from, 45) <= p.period.to;

/** Ce qu'il faut vendre pour payer une charge, un rythme, un produit retiré, le meilleur ou le pire jour. */
function ventesCiblees(texte: string, autre: boolean): Calcul | null {
  const couvrir =
    ici("combien|quel(?:le)?s?").test(texte) && ici("vendre|ca|chiffre|ventes?|clients?|couverts?").test(texte)
      ? COUVRIR.exec(texte)?.[1]
      : null;
  if (couvrir) return { genre: "couvrir", charge: couvrir };
  const rythme = autre || ici("consomm\\w*|utilis\\w*").test(texte) ? null : RYTHME.exec(texte);
  if (rythme) return { genre: "rythme", quoi: rythme[1]!, par: rythme[2] === "mois" ? "mois" : "semaine" };
  // « Hors livraison » : le mot retiré est un autre sujet, la question reste sur les ventes.
  const hors = !VENTES.test(texte) || AUTRE_SUJET.test(texte.replace(HORS, " ")) ? null : HORS.exec(texte)?.[1];
  // « Ventes de boissons sans alcool » : une famille de la carte, et non tout le reste.
  if (hors && !SAUF.test(texte) && !/(?<= |^)(?:sans|non) alcool/.test(texte)) return { genre: "hors", quoi: hors };
  const palmares = palmaresDemande(texte);
  if (palmares) return palmares;
  return null;
}

/** Combien de couverts, ou quel ticket moyen, pour atteindre une somme. */
function pourAtteindre(texte: string): Calcul | null {
  const a = ici(
    `combien de (?:couverts?|clients?|personnes?) a ${NOMBRE} pour (?:faire|atteindre|avoir) (?:les )?${NOMBRE}`,
  ).exec(texte);
  if (a && /[1-9]/.test(a[1]!))
    return { genre: "couverts_a", ticket: montant(a[1]!, a[2]), cible: montant(a[3]!, a[4]) };
  const ticket = ici(
    `(?:ticket|panier)(?: moyen)? (?:\\w+ ){0,4}(?:pour|si je veux) (?:faire|atteindre|avoir) (?:les )?${NOMBRE}`,
  ).exec(texte);
  if (ticket && !/par (?:mois|semaine|an)(?= |$)/.test(texte))
    return { genre: "ticket_pour", cible: montant(ticket[1]!, ticket[2]) };
  return null;
}

/** Les ventes qui laissent un bénéfice donné. */
function pourGagner(texte: string): Calcul | null {
  const benefice =
    ici(
      `combien (?:il |je |on |me |nous )*(?:(?:faut|faudrait|dois|doit|faire|vendre) )*(?:de |d )?(?:ca|chiffres?(?: d affaires?)?|ventes?|couverts?|clients?|je dois vendre|vendre) (?:\\w+ ){0,4}?(?:gagner|gagne|degager|benefice de|resultat de) (?:\\w+ ){0,3}?${NOMBRE}`,
    ).exec(texte) ??
    // « … pour avoir 1 500 € de bénéfice » : le mot arrive après le montant, et change tout le calcul (CA15-196).
    ici(
      `combien (?:\\w+ ){0,5}?(?:ca|chiffres?|ventes?|couverts?|clients?|vendre|personnes?|tables?) (?:\\w+ ){0,5}?${NOMBRE} (?:nets? )?(?:de |d )?(?:benefices?|resultat|profits?|gains?|benef)`,
    ).exec(texte) ??
    // « Quel CA pour gagner 5 000 € par mois ? », « combien il me faut de CA pour faire 5 000 € de bénéfice » (C19-363).
    ici(
      `(?:combien|quel(?:le)?s?) (?:\\w+ ){0,6}?(?:ca|chiffres?(?: d affaires?)?|ventes?|couverts?|clients?|vendre) (?:\\w+ ){0,5}?(?:pour|afin de|si je veux) (?:\\w+ ){0,3}?(?:(?:gagner|degager|benefices? de|resultat de) (?:\\w+ ){0,2}?${NOMBRE}|(?:avoir|faire|sortir|atteindre|obtenir) (?:\\w+ ){0,2}?${NOMBRE} (?:de |d )?(?:benefices?|resultat|profit))`,
    ).exec(texte);
  const somme = benefice && montant((benefice[1] ?? benefice[3])!, benefice[1] ? benefice[2] : benefice[4]);
  // « Gagner une étoile », « gagner 2 clients » : pas une somme d'argent (C19-366).
  const vise = somme && (somme.split(".")[0]!.length >= 3 || /(?:€|euros?)(?= |$)/.test(benefice[0])) ? somme : null;
  if (vise && !/(?<= |^)par (?:an|service)(?= |$)|(?<= |^)(?:de|en) (?:plus|moins)(?= |$)/.test(texte)) {
    const par = /(?<= |^)par (jour|semaine)(?= |$)/.exec(texte)?.[1] as "jour" | "semaine" | undefined;
    return {
      genre: "gagner",
      cible: vise,
      couverts: /(?<= |^)(?:couverts?|clients?|personnes?|tables?)(?= |$)/.test(texte),
      ...(par ? { par } : {}),
    };
  }
  // « Combien de couverts pour gagner 5 000 € de plus ? » : ce que ces ventes en plus doivent laisser, une fois payées.
  if (
    vise &&
    /(?<= |^)(?:de|en) plus(?= |$)/.test(texte) &&
    !/(?<= |^)par (?:an|jour|semaine|service)(?= |$)/.test(texte)
  )
    return { genre: "financer", montant: vise, salaire: false };
  return null;
}

/** Les ventes qui paient une dépense ou un salaire. */
function pourFinancer(texte: string): Calcul | null {
  const financer =
    ici(
      `(?:combien de|quel) (?:ca|chiffres?|ventes?) (?:\\w+ ){0,5}(?:financer|payer|couvrir|amortir|rembourser) (?:\\w+ ){0,5}${NOMBRE}`,
    ).exec(texte) ??
    ici(
      `si (?:j |on |je |nous )?(?:embauche\\w*|recrute\\w*|achete\\w*|investi\\w*|loue\\w*) (?:\\w+ ){0,5}${NOMBRE} (?:\\w+ ){0,5}combien de (?:ca|chiffre|ventes)`,
    ).exec(texte) ??
    // « Combien je dois vendre pour payer un salaire de 2 000 € ? » (C19-276).
    ici(
      `combien (?:il |je |on |me |nous )*(?:faut|faudrait|dois|doit|devons) (?:de |d )?(?:vendre|faire) (?:\\w+ ){0,3}?(?:financer|payer|couvrir|amortir|rembourser) (?:\\w+ ){0,5}?${NOMBRE}`,
    ).exec(texte);
  if (
    financer &&
    (montant(financer[1]!, financer[2]).split(".")[0]!.length >= 3 || /(?:€|euros?)(?= |$)/.test(financer[0]))
  )
    return {
      genre: "financer",
      montant: montant(financer[1]!, financer[2]),
      salaire: /(?<= |^)(?:salaires?|salariee?s?|embauche\w*|recrute\w*|employee?s?|net|brut)(?= |$)/.test(texte),
      ...(/ financer une economie de /.test(texte) ? { economie: true as const } : {}),
    };
  return null;
}

/** Une part à tenir : « quel CA pour 30 % de masse salariale », « achats pour rester à 28 % ». */
function partATenir(texte: string): Calcul | null {
  const caPourPart = ici(
    "(?:quel|combien de) (?:ca|chiffre(?: d affaires)?|ventes) (?:\\w+ ){0,4}?(?:pour|afin) (?:\\w+ ){0,3}?(\\d{1,2}(?:,\\d+)?) ?(?:%|pour cent|pourcents?) (?:de |d )?(masse salariale|personnel|salaires?|marchandises|food cost|cout matieres?)",
  ).exec(texte);
  if (caPourPart && Number(caPourPart[1]!.split(",")[0]) > 0)
    return {
      genre: "ca_pour_part",
      sujet: /masse|personnel|salaire/.test(caPourPart[2]!) ? "personnel" : "matiere",
      pct: caPourPart[1]!.replace(",", "."),
    };
  const plafond = ici(
    "(masse salariale|personnel|salaires?|achats?|matieres?|marchandises) (?:\\w+ ){0,3}(?:pour )?(?:rester|etre|tenir|ne pas depasser) (?:\\w+ ){0,2}?(\\d{1,2}(?:,\\d+)?) ?(?:%|pour cent|pourcents?)",
  ).exec(texte);
  if (plafond)
    return {
      genre: "plafond",
      sujet: /masse|personnel|salaire/.test(plafond[1]!) ? "personnel" : "matiere",
      pct: plafond[2]!.replace(",", "."),
    };
  return null;
}

/** Par trimestre, par an, un jour de la semaine à part, la médiane, le temps qu'il faut, un poste mois par mois. */
function decoupe(texte: string, autre: boolean, periode: PeriodeLue | null): Calcul | null {
  if (
    ici("(?:quel|meilleur|pire|par|chaque|combien de) (?:tri|se)mestres?|(trimestre|semestre) (?:par|apres) \\1").test(
      texte,
    ) &&
    !autre &&
    !/(?<= |^)tva(?= |$)/.test(texte)
  )
    return /(?<= |^)semestres?(?= |$)/.test(texte) ? { genre: "trimestres", semestre: true } : { genre: "trimestres" };
  if (ANNEES.test(texte) && !autre) return { genre: "annees" };
  const partJours = autre
    ? null
    : ici(
        "(?:parts?|pourcentages?|proportions?|%) (?:.* )?(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|week ?ends?)s?",
      ).exec(texte)?.[1];
  if (partJours) {
    const i = SEMAINE.indexOf(partJours);
    return { genre: "part_jours", rangs: i < 0 ? [5, 6] : [i], dit: i < 0 ? "le week-end" : `le ${partJours}` };
  }
  const sauf = autre ? null : SAUF.exec(texte)?.[1];
  if (sauf) {
    const i = SEMAINE.indexOf(sauf);
    return { genre: "sauf", rangs: i < 0 ? [5, 6] : [i], dit: i < 0 ? "week-ends" : `${sauf}s` };
  }
  if (ici("medianes?").test(texte) && !autre) return { genre: "mediane" };
  const duree = ici(
    `(?:combien de (?:temps|jours)|quand) (?:\\w+ ){0,6}?(?:faire|atteindre|arriver a) (?:les )?${NOMBRE}`,
  ).exec(texte);
  if (duree && !autre && montant(duree[1]!, duree[2]).split(".")[0]!.length >= 4)
    return { genre: "duree", cible: montant(duree[1]!, duree[2]) };
  if (PAR_MOIS.test(texte) && longue(periode) && !ici("objectifs?|previsions?|prevu\\w*|ca").test(texte)) {
    const poste = POSTES.find(([, re]) => re.test(texte));
    if (poste && !/nettes?|par (?:couvert|plat|produit|heure)/.test(texte)) return { genre: "postes", sujet: poste[0] };
  }
  return null;
}

/** « Si je vends 10 cafés de plus », « sur 1 000 € il me reste combien », « combien il manque pour 50 000 € ». */
function siJeVends(texte: string, autre: boolean): Calcul | null {
  // « Si je vends 10 cafés de plus par jour » : une quantité, et non 10 € (CA15-27).
  const unites =
    /(?<= |^)si (?:je |on |nous )?(?:vends?|vendais|vendait|fais|faisais) (\d{1,5}) (?!euros?(?= |$)|(?:de|en) (?:plus|moins)|%|pour ?cent|couverts?|clients?|personnes?|balles?|tickets?|heures?|jours?)([a-z]{3,}(?: (?!de plus|de moins|en plus|en moins|par )[a-z]+){0,3}?) (?:(?:de |en )(plus|moins)|supplementaires?)(?: (?:par|chaque|tous les|toutes les) (jour|semaine|mois)s?)?(?= |$)/.exec(
      texte,
    );
  if (unites && /[1-9]/.test(unites[1]!))
    return {
      genre: "unites",
      nombre: unites[1]!,
      produit: unites[2]!,
      sens: unites[3] === "moins" ? -1 : 1,
      par: (unites[4] as "jour" | "semaine" | "mois" | undefined) ?? null,
    };
  const si = ici(
    `si (?:je |on |nous )?(?:fais|faisais|fait|faisait|vends?|vendais|realise|gagne) ${NOMBRE} (?:\\w+ ){0,3}?(?:de |en )(plus|moins)`,
  ).exec(texte);
  if (si) return { genre: "gain", montant: montant(si[1]!, si[2]), sens: si[3] === "plus" ? 1 : -1 };
  const VENDUS = "(?:de |d )?(?:ventes?|vendus?|encaisses?|chiffre(?: d affaires)?|ca|recettes?)(?: ht| ttc)?";
  const RESTE = "(?:benefices?|gagn\\w*|reste\\w*|garde|garder|resultat|poche)";
  const sur =
    new RegExp(
      `^(?:sur|pour|quand (?:je |on )(?:vends?|fais|fait|encaisse)) ${NOMBRE} (?:${VENDUS} )?.*(?<= )${RESTE}(?= |$)`,
    ).exec(texte) ??
    new RegExp(`^(?:combien |quel )(?:\\w+ ){0,4}?${RESTE} (?:\\w+ ){0,2}?(?:sur|pour|avec) ${NOMBRE} ${VENDUS}$`).exec(
      texte,
    );
  if (sur && /^sur |ventes?|vendus?|vends?|encaiss|chiffre|(?<= )ca(?= |$)|recettes?|(?<= )fai[st](?= )/.test(texte))
    return { genre: "reste_sur", montant: montant(sur[1]!, sur[2]) };
  const cible = ici(
    `(?:atteindre|arriver a|aller a|faire|manque (?:\\w+ )?pour|finir (?:\\w+ ){0,3}?a|terminer (?:\\w+ ){0,3}?a|depasser) (?:les )?${NOMBRE}`,
  ).exec(texte);
  if (
    cible &&
    !autre &&
    /(?<= |^)(?:manque|reste|par jour|faut|dois|encore|vais|va|arriver|possible)(?= |$)/.test(texte) &&
    montant(cible[1]!, cible[2]).split(".")[0]!.length >= 4
  )
    return { genre: "manque", cible: montant(cible[1]!, cible[2]) };
  return null;
}

/** Boissons, alcool et nourriture. */
function parFamille(texte: string, autre: boolean, periode: PeriodeLue | null): Calcul | null {
  if (/(?<= |^)achats?(?= |$)/.test(texte) && /(?<= |^)moyen\w*(?= |$)/.test(texte) && /par mois/.test(texte))
    return { genre: "achats_par_mois" };
  if (
    BOISSON.test(texte) &&
    /(?<= |^)(?:clients?|couverts?|personnes?)(?= |$)/.test(texte) &&
    /(?<= |^)(?:par|depens\w*|consomm\w*)(?= |$)/.test(texte)
  )
    return { genre: "familles", parClient: true, alcool: false };
  if (/(?<= |^)boissons?(?= |$)/.test(texte) && NOURRITURE.test(texte) && !autre)
    return { genre: "familles", parClient: false, alcool: false };
  const alcool = ici("alcools?|alcoolise\\w*").test(texte);
  if (
    !autre &&
    (((alcool || ici("boissons?|nourriture|cuisine").test(texte)) && PART.test(texte)) ||
      (FAMILLE_SEULE.test(texte) && (VENTES.test(texte) || (!/nourriture/.test(texte) && !!periode))))
  )
    return { genre: "familles", parClient: false, alcool };
  return null;
}

/** Semaine par semaine, mois par mois. */
function parSemaineOuMois(texte: string, autre: boolean, periode: PeriodeLue | null): Calcul | null {
  if (/^(?:meilleures|pires) fins de semaine(?= |$)/.test(texte))
    return { genre: "semaines", mesure: "ca", weekEnds: true };
  // « Quelle sera ma plus mauvaise semaine ? » : l'avenir, que ce compte des semaines passées ne donne pas.
  if (SEMAINES.test(texte) && !/(?<= |^)(?:sera|seront|a venir|tva|depenses?|loyer)(?= |$)/.test(texte)) {
    // « Combien de beurre je consomme par semaine » ne parle pas des ventes.
    if (!autre && !/(?<= |^)(?:consomm\w*|utilis\w*|kilos?|litres?)(?= |$)/.test(texte))
      return { genre: "semaines", mesure: "ca" };
    if (!/(?<= |^)(?:heures?|jours?|repos|contrats?|fournisseurs?|plannings?|reservations?)(?= |$)/.test(texte)) {
      if (/(?<= |^)(?:ticket|panier)(?= |$)/.test(texte)) return { genre: "semaines", mesure: "ticket" };
      if (/(?<= |^)(?:couverts?|clients?)(?= |$)/.test(texte)) return { genre: "semaines", mesure: "couverts" };
      if (/(?<= |^)achats(?= |$)/.test(texte)) return { genre: "semaines", mesure: "achats" };
    }
  }
  // « Mes achats par mois » : le total du seul mois en cours répondait à la place (C19-485).
  if (ACHATS_PAR_MOIS.test(texte)) return { genre: "semaines", mesure: "achats", parMois: true };
  if (PAR_MOIS.test(texte) && VENTES.test(texte) && !autre) {
    // Une année entière a déjà sa réponse, mois par mois et classée.
    if (longue(periode) && (periode!.nature !== "annee" || /evolu/.test(texte))) return { genre: "mois" };
  }
  return null;
}

/** `periode` : celle de la réponse d'avant, quand la question n'en dit pas (« et la marge ? » après six mois de salaires). */
export function calculDemande(
  texte: string,
  today: string,
  periode: PeriodeLue | null = lirePeriode(texte, today),
): Calcul | null {
  const juge = JOUR_NORMAL.exec(texte);
  if (juge) {
    const mots = juge.slice(1).filter(Boolean) as string[];
    const service = mots.find((x) => x === "midi" || x === "soir") as "midi" | "soir" | undefined;
    return { genre: "jour_habituel", jour: mots.find((x) => x !== service)!, service: service ?? null };
  }
  const autre = AUTRE_SUJET.test(texte);
  const limite = mesureDemande(texte) ?? seuilDemande(texte) ?? ticketsDemandes(texte) ?? limiteDemandee(texte);
  if (limite) return limite;
  return (
    ventesCiblees(texte, autre) ??
    pourAtteindre(texte) ??
    pourGagner(texte) ??
    pourFinancer(texte) ??
    partATenir(texte) ??
    decoupe(texte, autre, periode) ??
    siJeVends(texte, autre) ??
    parFamille(texte, autre, periode) ??
    parSemaineOuMois(texte, autre, periode)
  );
}

/** « Mon CA par an », « évolution sur 3 ans », « comparer 2024, 2025 et 2026 » : une ligne par année (C19-388). */
const VENTES_OU_RIEN =
  "(?:evolution|evolue\\w*|compar\\w*|(?:l |d )?historique|(?:de |des |du |d )?(?:mes |mon |ma |le |les |nos |notre )?(?:ventes?|ca|chiffres?(?: d affaires?)?|recettes?|activite))";
const ANNEES = new RegExp(
  `^(?:quel(?:le)? (?:est |a ete )?|montre moi |donne moi )?(?:mon |ma |mes |le |les |l |nos |notre )?${VENTES_OU_RIEN}(?: ${VENTES_OU_RIEN})? (?:par an(?:nee)?|(?:pour )?chaque annee|annee (?:par|apres) annee|(?:sur|des|de|pour) (?:les )?(?:[2-9]|deux|trois|quatre|cinq) (?:dernieres )?(?:ans|annees)(?: passees)?|(?:en |entre |de )?20\\d\\d (?:et )?20\\d\\d (?:et )?20\\d\\d)$`,
);
const ECART = ici(
  "differences?|ecarts?|baisse\\w*|hausses?|augment\\w*|evolu\\w*|progress\\w*|croissance|chang\\w*|perdu|gagne|compar\\w*|(?:en|de) (?:plus|moins)",
);
/**
 * « La différence entre novembre et octobre » : deux périodes à comparer, et non la plage qui va de l'une à l'autre. La plus
 * récente passe devant. « Croissance depuis l'an dernier » : cette année face à la précédente.
 */
export function relireEcart(texte: string, today: string): string {
  if (!ECART.test(texte)) return texte;
  const depuis =
    /(?<= |^)depuis (l annee derniere|l an dernier|l an passe|l annee passee|le mois dernier|la semaine derniere)(?= |$)/.exec(
      texte,
    );
  if (depuis) {
    const ici = /semaine/.test(depuis[1]!) ? "cette semaine" : /mois/.test(depuis[1]!) ? "ce mois ci" : "cette annee";
    return `${texte.replace(depuis[0], "").trim()} ${ici} par rapport a ${depuis[1]}`;
  }
  const m = /(?<= |^)entre (?:le |la |l )?(.+?) et (?:le |la |l )?(.+)$/.exec(texte);
  if (!m) return texte;
  const a = lirePeriode(m[1]!, today),
    b = lirePeriode(m[2]!, today);
  if (!a || !b || a.entiere.from === b.entiere.from) return texte;
  const [recente, ancienne] = a.entiere.from > b.entiere.from ? [m[1], m[2]] : [m[2], m[1]];
  const reste = texte.slice(0, m.index).trim();
  return `${reste} ${recente} par rapport a ${ancienne}`.trim();
}

/** « Les samedis de novembre à plus de 8 000 € » : il reste « de novembre ». */
function sansLimite(texte: string): string {
  const dit = borneEcrite(texte)?.dit;
  return (dit ? texte.replace(dit, " ") : texte)
    .replace(DERNIERE_FOIS, " ")
    .replace(UNITE, " ")
    .replace(/ +/g, " ")
    .trim();
}
/** « Sans les lundis », « la part du samedi », « semaine par semaine » : ces mots ne sont pas la période demandée. */
export const sansMotsDuCalcul = (texte: string, c: Calcul): string =>
  sansMotsDeLaMesure(texte, c) ??
  sansMotsDuSeuil(texte, c) ??
  (c.genre === "limite" || c.genre === "tickets"
    ? sansLimite(texte)
    : c.genre === "hors"
      ? texte.replace(HORS, "").replace(/ +/g, " ").trim()
      : c.genre === "rythme"
        ? texte.replace(RYTHME, "").trim()
        : c.genre === "palmares"
          ? texte
              .replace(new RegExp(`(?<= |^)${UN_JOUR}(?= |$)`), "")
              .replace(/ +/g, " ")
              .trim()
          : c.genre === "semaines"
            ? texte
                .replace(/(?<= |^)(?:semaine (?:par|apres)|par|chaque) semaine(?= |$)/, "")
                .replace(/ +/g, " ")
                .trim()
            : c.genre === "sauf"
              ? texte.replace(SAUF, "").replace(/ +/g, " ").trim()
              : c.genre === "part_jours"
                ? texte
                    .replace(
                      /(?<= |^)(?:du |de |le |les |des )?(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|week ?end)s?(?= |$)/,
                      "",
                    )
                    .trim()
                : texte);

const jourDe = (rangs: readonly number[]) => (rangs.length > 1 ? "week end" : SEMAINE[rangs[0]!]!);
const ecrit = (n: string) => `${n.replace(".", ",")} euros`;
/** Les calculs qui visent une somme ou une part. */
type But = Extract<
  Calcul,
  {
    genre:
      | "duree"
      | "financer"
      | "gagner"
      | "ticket_pour"
      | "couverts_a"
      | "ca_pour_part"
      | "plafond"
      | "manque"
      | "unites"
      | "gain"
      | "reste_sur";
  }
>;
function phraseDuBut(c: But): string {
  switch (c.genre) {
    case "duree":
      return `combien de temps pour faire ${ecrit(c.cible)}`;
    case "financer":
      return `combien de ca pour financer ${c.salaire ? "un salaire de " : c.economie ? "une economie de " : ""}${ecrit(c.montant)}`;
    case "gagner":
      return `combien de ${c.couverts ? "couverts" : "ca"} pour gagner ${ecrit(c.cible)}`;
    case "ticket_pour":
      return `ticket moyen pour faire ${ecrit(c.cible)}`;
    case "couverts_a":
      return `combien de couverts a ${ecrit(c.ticket)} pour faire ${ecrit(c.cible)}`;
    case "ca_pour_part":
      return `quel ca pour ${c.pct.replace(".", ",")} % de ${c.sujet === "personnel" ? "masse salariale" : "marchandises"}`;
    case "plafond":
      return `${c.sujet === "personnel" ? "masse salariale" : "achats"} pour rester a ${c.pct.replace(".", ",")} %`;
    case "manque":
      return `combien il manque pour ${ecrit(c.cible)}`;
    case "unites":
      return `si je vends ${c.nombre} ${c.produit} de ${c.sens > 0 ? "plus" : "moins"}${c.par ? ` par ${c.par}` : ""}`;
    case "gain":
      return `si je fais ${ecrit(c.montant)} de ${c.sens > 0 ? "plus" : "moins"}`;
    case "reste_sur":
      return `sur ${ecrit(c.montant)} de ventes il me reste combien`;
  }
}
/** Les calculs sur les ventes, les achats et leur découpage. */
function phraseDesVentes(c: Exclude<Calcul, But | Mesure | Seuil>): string {
  switch (c.genre) {
    case "hors":
      return `ventes hors ${c.quoi}`;
    case "rythme":
      return `combien de ${c.quoi} par ${c.par}`;
    case "couvrir":
      return `combien vendre pour payer ${c.charge}`;
    case "palmares":
      return `${c.sens === "haut" ? "meilleur" : "pire"} ${SEMAINE[c.rang]}`;
    case "tickets":
      return `combien de tickets ${phraseDeLaLimite(c)}`;
    case "limite": {
      const quoi = c.rangs ? c.rangs.map((i) => `${SEMAINE[i]}s`).join(" et ") : c.unite;
      return `${c.derniere ? "derniers" : "combien de"} ${quoi} ${phraseDeLaLimite(c)}`;
    }
    case "semaines":
      if (c.parMois) return "achats par mois";
      return `${{ ca: "ventes", couverts: "couverts", ticket: "ticket moyen", achats: "achats" }[c.mesure]} semaine par semaine`;
    case "mois":
      return c.douze ? "ventes par mois des 12 derniers mois" : "evolution des ventes";
    case "postes":
      return `evolution ${{ personnel: "de la masse salariale", matiere: "du cout matiere", marge: "de la marge" }[c.sujet]}`;
    case "sauf":
      return `ventes sans les ${jourDe(c.rangs)}s`;
    case "part_jours":
      return `part du ${jourDe(c.rangs)}`;
    case "mediane":
      return "mediane des ventes";
    case "jour_habituel":
      return `ventes de ${c.jour} par rapport a d habitude`;
    case "trimestres":
      return c.semestre ? "ventes par semestre" : "ventes par trimestre";
    case "annees":
      return "ventes par an";
    case "familles":
      return c.parClient ? "boissons par client" : c.alcool ? "part de l alcool" : "boissons contre nourriture";
    case "achats_par_mois":
      return "achats moyens par mois";
  }
}
/** La question courte d'un calcul, relue telle quelle par `calculDemande` : elle suit la conversation (« et en octobre ? »). */
export function phraseDuCalcul(c: Calcul): string {
  switch (c.genre) {
    case "mois_a":
    case "achats_a":
    case "service_a":
    case "service_palmares":
    case "prix_carte":
    case "sans_fiche":
    case "points":
    case "ticket_service":
    case "cout_planning":
    case "ventes_du_jour":
    case "ventes_du_service":
      return phraseDuSeuil(c);
    case "heures":
    case "serie":
    case "par_couvert":
    case "prix_achat":
    case "autonomie":
    case "tenir_baisse":
    case "produits_achetes":
    case "fermer":
    case "feries":
    case "battre":
    case "rythme_vise":
    case "charge_passe":
      return phraseDeLaMesure(c);
    case "duree":
    case "financer":
    case "gagner":
    case "ticket_pour":
    case "couverts_a":
    case "ca_pour_part":
    case "plafond":
    case "manque":
    case "unites":
    case "gain":
    case "reste_sur":
      return phraseDuBut(c);
    default:
      return phraseDesVentes(c);
  }
}

const SEUL = new RegExp(
  `^(?:et )?(?:(?:pour|de|avec|a|si|je|fais|faire|atteindre|vends) )*${NOMBRE}(?: (?:de|en) (plus|moins))?$`,
);
/** « Et les samedis ? », « et les semaines ? », après une limite. */
const UNITE_SEULE = new RegExp(
  `^(?:et )?(?:combien de |pour |que )?(?:les |des )?(jours|semaines|week ?ends|mois|${NOM_DE_JOUR}s(?: et (?:les )?${NOM_DE_JOUR}s)*)$`,
);
/** « Mon CA par an », puis « et par mois ? ». */
const PAR_DUREE = /^(?:et )?par (?:an|annee|trimestre|semestre|mois)$/;
const JOUR_SEUL =
  /^(?:et )?(?:sans |hors |sauf )?(?:le |les |du |des |de |la part du )?(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|week ?end)s?$/;
/** « Et de bières ? », « et par mois ? », après « combien de cafés par semaine ». */
function suiteDuRythme(texte: string, c: Extract<Calcul, { genre: "rythme" }>): Calcul | null {
  const quoi = /^(?:et )?(?:combien )?(?:de|d|des|les|le|la) ([a-z]{3,}(?: [a-z]{2,}){0,3})$/.exec(texte)?.[1];
  if (/^(?:et )?par (?:semaine|mois)$/.test(texte)) return { ...c, par: texte.endsWith("mois") ? "mois" : "semaine" };
  return quoi &&
    !quoi.split(" ").some((w) => MOTS_DE_PERIODE.has(w) && !/^(?:midi|soir|jour|du|de|la|le|au)$/.test(w)) &&
    !AUTRE_SUJET.test(quoi) &&
    !VENTES.test(quoi)
    ? { ...c, quoi }
    : null;
}
/** « Et le pire ? », « et le lundi ? », après le meilleur samedi. */
function suiteDuPalmares(
  texte: string,
  c: Extract<Calcul, { genre: "palmares" }>,
  jour: string | undefined,
): Calcul | null {
  if (jour && SEMAINE.includes(jour)) return { ...c, rang: SEMAINE.indexOf(jour) };
  const sens = new RegExp(`^(?:et )?(?:le |les |quel est le )?(?:(${FORT})|(${FAIBLE}))$`).exec(texte);
  return sens ? { ...c, sens: sens[1] ? "haut" : "bas" } : null;
}
/** « Et les samedis ? », « et en dessous de 5 000 ? », après une limite. */
function suiteDeLaLimite(texte: string, c: Extract<Calcul, { genre: "limite" | "tickets" }>): Calcul | null {
  const unite = c.genre === "limite" ? UNITE_SEULE.exec(texte)?.[1] : null;
  if (unite && c.genre === "limite")
    return limiteDemandee(`${c.derniere ? "derniers" : "combien de"} ${unite} ${phraseDeLaLimite(c)}`);
  const borne = borneEcrite(texte);
  const autour = borne && texte.replace(borne.dit, "").replace(/(?<= |^)(?:et|avec|les|jours|tickets|de)(?= |$)/g, "");
  if (borne && !/[a-z]{2,}/.test(autour!)) {
    const { de: _de, a: _a, compris: _compris, ...reste } = c;
    return {
      ...reste,
      ...(borne.personnes ? { mesure: "couverts" as const } : {}),
      ...(borne.de ? { de: borne.de } : {}),
      ...(borne.a ? { a: borne.a } : {}),
      ...(borne.compris ? { compris: true as const } : {}),
    } as Calcul;
  }
  return null;
}
/** Le même calcul avec une autre somme ; `sens` : « de plus » ou « de moins », s'il est dit. */
function avecLaSomme(c: Calcul, n: string, sens: string | undefined): Calcul | null {
  switch (c.genre) {
    case "tickets":
    case "limite":
      return c.de && c.a ? null : c.de ? { ...c, de: n } : { ...c, a: n };
    case "manque":
    case "duree":
    case "ticket_pour":
    case "gagner":
    case "couverts_a":
      return { ...c, cible: n };
    case "financer":
    case "charge_passe":
    case "reste_sur":
    case "rythme_vise":
      return { ...c, montant: n };
    case "gain":
      return { ...c, montant: n, sens: sens ? (sens === "plus" ? 1 : -1) : c.sens };
    default:
      return null;
  }
}
/** Une autre mesure, une autre durée ou un autre poste, dans le même découpage. */
function suiteDuDecoupage(texte: string, c: Calcul): Calcul | null {
  if (c.genre === "semaines" && !c.parMois) {
    const mesure = /^(?:et )?(?:les? |mes |mon )?(ca|ventes|couverts|clients|ticket(?: moyen)?|achats)$/.exec(
      texte,
    )?.[1];
    if (mesure)
      return {
        genre: "semaines",
        mesure:
          /ca|ventes/.test(mesure) && mesure !== "achats"
            ? "ca"
            : mesure.startsWith("ticket")
              ? "ticket"
              : mesure === "achats"
                ? "achats"
                : "couverts",
      };
  }
  if ((c.genre === "annees" || c.genre === "trimestres" || c.genre === "mois") && PAR_DUREE.test(texte))
    return /mois$/.test(texte)
      ? { genre: "mois", douze: true }
      : /semestre$/.test(texte)
        ? { genre: "trimestres", semestre: true }
        : { genre: /trimestre$/.test(texte) ? "trimestres" : "annees" };
  if (c.genre === "postes" || c.genre === "mois") {
    const reste = /^(?:et )?(?:la |le |les |ma |mon |mes )?(.+)$/.exec(texte)?.[1] ?? "";
    if (/^(?:ca|ventes)$/.test(reste)) return { genre: "mois" };
    if (/^(?:masse salariale|personnel|salaires)$/.test(reste)) return { genre: "postes", sujet: "personnel" };
    if (/^(?:cout )?matieres?$/.test(reste)) return { genre: "postes", sujet: "matiere" };
    if (/^marge(?: brute)?$/.test(reste)) return { genre: "postes", sujet: "marge" };
  }
  return null;
}
/** « Et pour 220 000 ? », « et en dessous de 5 000 ? », « et du dimanche ? » : le calcul d'avant, avec ce seul changement. */
export function suiteDuCalcul(texte: string, c: Calcul): Calcul | null {
  const seuil = suiteDeLaMesure(texte, c) ?? suiteDuSeuil(texte, c);
  if (seuil) return seuil;
  const jour = JOUR_SEUL.exec(texte)?.[1];
  if (jour && c.genre === "jour_habituel") return { ...c, jour };
  if (jour && (c.genre === "sauf" || c.genre === "part_jours"))
    return calculDemande(`${c.genre === "sauf" ? "ventes sans les" : "part du"} ${jour}`, "2026-01-01", null);
  if (c.genre === "hors") {
    const quoi = /^(?:et )?(?:hors|sans|sauf) /.test(texte) ? HORS.exec(texte)?.[1] : null;
    return quoi ? { genre: "hors", quoi } : null;
  }
  if (c.genre === "rythme") return suiteDuRythme(texte, c);
  if (c.genre === "palmares") return suiteDuPalmares(texte, c, jour);
  const limite = c.genre === "limite" || c.genre === "tickets" ? suiteDeLaLimite(texte, c) : null;
  if (limite) return limite;
  const m = SEUL.exec(texte);
  // « Et 2025 ? » demande une année.
  if (m && !/^20[1-4]\d$/.test(m[1]!)) return avecLaSomme(c, montant(m[1]!, m[2]), m[3]);
  if (c.genre === "manque" && /^(?:et )?(?:ca fait combien )?par jour$/.test(texte)) return c;
  return suiteDuDecoupage(texte, c);
}
