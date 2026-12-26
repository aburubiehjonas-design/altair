/**
 * Questions d'IA.LTAIR qui demandent un calcul et non un total : « combien de jours au-dessus de 9 000 € », « semaine par
 * semaine », « il me manque combien pour faire 200 000 ». Sans cette lecture, le total du mois répondrait à la place.
 */
import { relireTournure } from "./tournures";
import { relireFamille } from "./familles";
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
  | { genre: "semaines"; mesure: "ca" | "couverts" | "ticket" | "achats" }
  | { genre: "mois" }
  | { genre: "postes"; sujet: "personnel" | "matiere" | "marge" }
  | { genre: "sauf"; rangs: readonly number[]; dit: string }
  | { genre: "mediane" }
  | { genre: "duree"; cible: string }
  | { genre: "trimestres" }
  | { genre: "part_jours"; rangs: readonly number[]; dit: string }
  | { genre: "financer"; montant: string; salaire: boolean }
  | { genre: "gagner"; cible: string; couverts: boolean }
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

const HORS = ici(
  "(?:hors|sans|sauf|hormis|excepte)(?: compter)?(?: (?:la|le|les|l|mes))? (a emporter|sur place|uber eats|(?!(?:taxes?|tva|charges?|impots?|vacances|feries?|fermes?|compter|rien|remises?|offerts?|jours?|doute|moi|toi|fiches?|recettes?|prix|familles?|categories?|que|le|la|les|week|ce|cette|erreurs?|personne)(?= |$))[a-z]{3,})",
);
const RYTHME = new RegExp(
  "(?<= |^)(?:combien|nombre|ventes?) (?:de |d |des )((?!(?:ca|ventes?|euros?|fois|chiffres?|kilos?|litres?|argent|semaines?|mois|produits?|plats? vendus|articles?|services?|recettes?)(?= |$))[a-z]{3,}(?: (?:de |du |des |d |au |aux |a la )?(?!par |vendu|je |on |nous |en |se )[a-z]+)?) (?:(?:vendue?s?|je|on|nous|vends?|vendons|en moyenne) )*par (semaine|mois)(?= |$)",
);
const COUVRIR = ici(
  "(?:payer|couvrir|rembourser|financer) (?:mon |le |la |l |mes |les |ma )?(loyers?|electricite|energie|gaz|eau|assurances?|telephone|internet|credit|emprunt|comptable|honoraires|publicite)",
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

/** `periode` : celle de la réponse d'avant, quand la question n'en dit pas (« et la marge ? » après six mois de salaires). */
export function calculDemande(
  texte: string,
  today: string,
  periode: PeriodeLue | null = lirePeriode(texte, today),
): Calcul | null {
  const autre = AUTRE_SUJET.test(texte);
  const limite = mesureDemande(texte) ?? seuilDemande(texte) ?? ticketsDemandes(texte) ?? limiteDemandee(texte);
  if (limite) return limite;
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
  const gagner = ici(
    `combien (?:il |je |on |me |nous )*(?:(?:faut|faudrait|dois|doit|faire|vendre) )*(?:de |d )?(?:ca|chiffres?(?: d affaires?)?|ventes?|couverts?|clients?|je dois vendre|vendre) (?:\\w+ ){0,4}?(?:gagner|gagne|degager|benefice de|resultat de) (?:\\w+ ){0,3}?${NOMBRE}`,
  ).exec(texte);
  if (gagner && !/(?<= |^)par (?:an|jour|semaine|service)(?= |$)|(?<= |^)(?:de|en) (?:plus|moins)(?= |$)/.test(texte))
    return {
      genre: "gagner",
      cible: montant(gagner[1]!, gagner[2]),
      couverts: /(?<= |^)(?:couverts?|clients?)(?= |$)/.test(texte),
    };
  const financer =
    ici(
      `(?:combien de|quel) (?:ca|chiffres?|ventes?) (?:\\w+ ){0,5}(?:financer|payer|couvrir|amortir|rembourser) (?:\\w+ ){0,5}${NOMBRE}`,
    ).exec(texte) ??
    ici(
      `si (?:j |on |je |nous )?(?:embauche\\w*|recrute\\w*|achete\\w*|investi\\w*|loue\\w*) (?:\\w+ ){0,5}${NOMBRE} (?:\\w+ ){0,5}combien de (?:ca|chiffre|ventes)`,
    ).exec(texte);
  if (financer && montant(financer[1]!, financer[2]).split(".")[0]!.length >= 3)
    return {
      genre: "financer",
      montant: montant(financer[1]!, financer[2]),
      salaire: /(?<= |^)(?:salaires?|salariee?s?|embauche\w*|recrute\w*|employee?s?|net|brut)(?= |$)/.test(texte),
    };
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
  if (
    ici("(?:quel|meilleur|pire|par|chaque|combien de) trimestres?|trimestre (?:par|apres) trimestre").test(texte) &&
    !autre
  )
    return { genre: "trimestres" };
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
  if (SEMAINES.test(texte)) {
    // « Combien de beurre je consomme par semaine » ne parle pas des ventes.
    if (!autre && !/(?<= |^)(?:consomm\w*|utilis\w*|kilos?|litres?)(?= |$)/.test(texte))
      return { genre: "semaines", mesure: "ca" };
    if (!/(?<= |^)(?:heures?|jours?|repos|contrats?|fournisseurs?|plannings?|reservations?)(?= |$)/.test(texte)) {
      if (/(?<= |^)(?:ticket|panier)(?= |$)/.test(texte)) return { genre: "semaines", mesure: "ticket" };
      if (/(?<= |^)(?:couverts?|clients?)(?= |$)/.test(texte)) return { genre: "semaines", mesure: "couverts" };
      if (/(?<= |^)achats(?= |$)/.test(texte)) return { genre: "semaines", mesure: "achats" };
    }
  }
  if (PAR_MOIS.test(texte) && VENTES.test(texte) && !autre) {
    // Une année entière a déjà sa réponse, mois par mois et classée.
    if (longue(periode) && (periode!.nature !== "annee" || /evolu/.test(texte))) return { genre: "mois" };
  }
  return null;
}

/** « CA desserts novembre », comme on l'écrit au téléphone : « CA des desserts ». Sans le « des », le total répondrait. */
export const relireRaccourci = (texte: string): string =>
  relireFamille(relireTournure(texte))
    // « Si je réduis mes achats de 10 % je gagne combien » : la même question que « si mes achats baissent de 10 % ».
    .replace(
      /^(?:(?:mon |le )?(?:benefice|resultat|gain) |(?:combien )?(?:j |je |on )?(?:economis\w*|gagn\w*)(?: combien)? )?si (?:je |on |nous )(baiss\w*|redui\w*|diminu\w*|coup\w*|augment\w*) (?:(?:de )?(\d{1,2}(?:,\d+)? ?%) )?((?:les |la |le |l |mes |ma |mon |des |du |de la |d |de mes )?(?:masse salariale|charges?|depenses?|frais|achats?|marchandises?|personnel|salaires?|loyer|energie|electricite|gaz|nourriture))(?: (?:de )?(\d{1,2}(?:,\d+)? ?%))?( .*)?$/,
      (tout, verbe: string, avant: string | undefined, quoi: string, apres: string | undefined, fin = "") => {
        const pct = avant ?? apres;
        return pct
          ? `si ${quoi
              .replace(/(?:de )?(?:la|ma) masse salariale/, "le personnel")
              .replace(/^(?:des|d|de mes) /, "mes ")
              .replace(/^du /, "le ")
              .replace(
                /^de la /,
                "la ",
              )} ${verbe.startsWith("augment") ? "augmente" : "baisse"} de ${pct}${/combien|gagn|economis|quoi/.test(fin) ? "" : fin}`
          : tout;
      },
    )
    // « Que se passe-t-il si je perds 15 % de clients » : la simulation des ventes en moins.
    .replace(
      /^(?:(?:que|qu est ce qui|qu est ce qu il) (?:se )?(?:passe|passerait|arrive|arriverait)(?: t il)? |(?:ca|cela) (?:fait|donne|donnerait|ferait) quoi )?si (?:je |on |nous )(per[dt]\w*|gagn\w*) (\d{1,2}(?:,\d+)? ?(?:%|pour ?cents?)) (?:de |d |des )?(?:mes |mon )?(?:clients?|clientele|couverts?|ventes?|ca|chiffre(?: d affaires)?)$/,
      (_, verbe: string, pct: string) => `si je vends ${pct} de ${verbe.startsWith("per") ? "moins" : "plus"}`,
    )
    // « Combien de temps pour amortir un four à 8 000 € » : les ventes qu'il faut pour le payer.
    .replace(
      /^(?:en |dans )?combien (?:de temps|de mois|d annees)(?: (?:faut il|il faut|me faut il))? pour (?:amortir|rentabiliser) (?!.*(?:prets?|emprunts?|credit))(?=.*\d{3})/,
      "combien de ca pour amortir ",
    )
    // « Combien j'ai jeté cette semaine » : les pertes notées, et non les achats.
    .replace(
      /^(?:combien |qu est ce que |ce que )?(?:j ai|on a|a t on|ai je|nous avons) (?:jete|gaspille|perdu en stock)(?! combien)(?= |$)/,
      "pertes",
    )
    // « Combien on fait par serveur » : la limite est dite, au lieu des ventes par service.
    .replace(
      /^combien (?:on |je |nous )?(?:fait|fais|faisons|vend|vends)(?: on)? par (?:serveuse|serveur|employe|salarie|personne en salle)$/,
      "ventes par serveur",
    )
    // « Le café vend combien par mois », l'adresse déjà lue ; « combien se vend le café », le produit.
    .replace(/^(?:(?:le|la|l) )?(?:vend|fait) combien par (mois|semaine|jour)$/, "ca moyen par $1")
    .replace(/^combien (?:vend|fait) par (mois|semaine|jour)$/, "ca moyen par $1")
    .replace(/^(?:a )?combien se vend(?:ent)? (?:le |la |les |l |mon |ma |mes )?(?=\w)/, "ventes de ")
    // « Je dois payer double ? » : la règle des jours fériés, et non les factures.
    .replace(
      /^(?:et )?(?:est ce que |est ce qu )?(?:je dois |on doit |il faut |dois je |faut il )(?:les |le )?payer (?:en )?double$/,
      "majoration jour ferie",
    )
    // « Est-ce que tout le monde est venu ? » : les pointages qui manquent.
    .replace(
      /^(?:est ce que |est ce qu )?tout le monde (?:est|etait) (?:bien )?(?:venu|la|present|arrive)(?= |$)/,
      "qui n a pas pointe",
    )
    // « Donne-moi trois idées pour vendre plus » : les pistes de rentabilité.
    .replace(
      /^(?:donne moi |as tu |tu as |j aimerais )?(?:une?|des|deux|trois|quatre|cinq|\d{1,2}|quelques) (?:idees?|conseils?|pistes?|astuces?) pour (?:vendre|gagner|ameliorer|augmenter|etre).*$/,
      "comment etre plus rentable",
    )
    // « CA du mois de décembre », en décembre : les ventes faites, comme « CA de décembre », et non la prévision.
    .replace(
      /^((?:(?:quel est |c est quoi )?(?:le |mon |notre )?)(?:ca|chiffre(?: d affaires)?)|(?:mes |les )?ventes) (?:du |le |pour le |au |sur le )?mois (?:de |d )(?=(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?= |$))/,
      "$1 de ",
    )
    // « Jeudi 17 au soir », « ca de samedi 12 » : le jour du mois, et non le mois entier (CA15-34).
    .replace(
      /(?<= |^)(?:(?:du |de |le )?(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)) (\d{1,2})(?= (?:au |le )?(?:soir|midi|matin)(?= |$)| par (?:rapport|restaurant)|$)/,
      "du $1",
    )
    // « Quel jour de la semaine je vends le plus de vin » : les jours comparés, et non cette semaine (CA15-29).
    .replace(
      /^(quels? jours?) de la semaine (?=(?:est ce que |est ce qu )?(?:je |on |nous )(?:vends?|vendons) (?:le )?(?:plus|moins) (?:de |d ))/,
      "$1 ",
    )
    // « Une température anormale cette semaine », « le frigo a eu un problème » : les relevés (CA15-28).
    .replace(
      /^(?:est ce qu |est ce que )?(?:il y a eu|il y a|y a t il eu|y a t il|y a eu|j ai eu|on a eu|des|une|un|quelles?|y a|avons nous eu) (?:une |des |un |les )?(?:temperatures?|releves?) (?:anormales?|anormaux|hors limites?|trop (?:hautes?|elevees?|basses?)|mauvaises?)(?= |$)/,
      "temperatures relevees",
    )
    .replace(
      /^(?:est ce que |est ce qu )?(?:le |la |les |un |une |mon |mes )?(frigos?|congelateurs?|chambres? froides?)((?: (?:de|du|d) (?:la |l )?\w+){0,2}) (?:a|ont|avait|avaient) (?:eu )?(?:un |des |une )?(?:problemes?|soucis?|pannes?|alertes?)(?= |$)/,
      "temperature $1$2 des 7 derniers jours",
    )
    // « Le tiramisu marche bien ? » : ses ventes.
    .replace(
      /^(?:est ce que |est ce qu )?(?:le |la |les |l |mon |ma |mes )(?!(?:restaurants?|restos?|brasseries?|bistrots?|affaires?|terrasse|midi|soir|matin|semaine|mois|annee|site|page|application|connexion|caisse|sonde|frigos?|promotions?|offres?|equipe|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|week|livraison|emporter|service|carte|menu|publicite|pub)(?= |$))([a-z]{4,}(?: [a-z]{4,})?) (?:marche|marchent|se vend|se vendent|part|partent) (?:bien|mal|encore)$/,
      "ventes de $1",
    )
    // « Combien coûte un client » : son coût, et non le ticket moyen.
    .replace(/^combien (?:me |ca |nous )?(?:coute|revient) (?:un |chaque )client(?= |$)/, "combien me coute un couvert")
    .replace(
      /^combien (?:me |ca |nous )?coute une heure (?:de |en |d )(?:cuisine|salle|service|serveur|cuisinier|travail|equipe)$/,
      "cout d une heure de travail",
    )
    // « Le temps joue sur mes ventes ? » : la pluie et le chiffre d'affaires.
    .replace(
      /^(?:est ce que )?(?:le temps|la meteo|la pluie|le mauvais temps) (?:joue|influence|change|impacte|a un impact|a un effet)(?: beaucoup| vraiment)? (?:sur )?(?:mes |les |mon |le )?(?:ventes?|ca|chiffre(?: d affaires)?|clients?|frequentation)$/,
      "est ce que la pluie fait baisser mon chiffre",
    )
    // « Mon loyer est-il trop cher ? » : sa part des ventes.
    .replace(
      /^(?:est ce que )?(?:mon |le |notre )?loyer (?:est|c est)(?: il)? (?:trop )?(?:cher|eleve|lourd|haut|normal|correct)$/,
      "le loyer represente combien",
    )
    // « Combien de serveurs samedi soir » : la salle, et non toute l'équipe (CA15-37).
    .replace(
      /^combien (?:de |d )(serveu(?:rs?|ses?)|cuisiniers?) (?:(?:travaillent|travaillaient|il y a|j ai|on a|sont prevus|sont la) )?(?=(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|demain|hier|aujourd hui|ce soir|ce midi)(?= |$))/,
      (_, m: string) => `qui travaille en ${m.startsWith("s") ? "salle" : "cuisine"} `,
    )
    // « Fermé le 31 décembre ? », « on est ouvert le 1er janvier ? » : les fermetures notées, que la prévision connaît.
    .replace(
      /^(?:est ce que |est ce qu )?(?:(?:on |je |nous |(?:le |la |mon |ma )(?:restaurant|resto|cafe|brasserie|bistrot|bar) )?(?:est |suis |sera |serai |sommes )?(?:ouverts?|fermes?)|(?:suis je|est on|sommes nous) (?:ouverts?|fermes?)) (?=(?:le \d{1,2}(?:er)?(?: [a-z]{3,})?|demain|(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)(?: prochain)?)$)/,
      "prevision fermeture ",
    )
    // « Prépare-moi le mois de janvier » : ce qui est prévu, et non le mois de janvier passé.
    .replace(
      /^(?:prepare|anticipe|preparer|anticiper)(?: moi| nous)? (?=(?:le mois |la semaine |les vacances |janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre))(?!.*(?:planning|commandes?|dossier|paies?|compta\w*))/,
      "prevision du ca de ",
    )
    // « Si j'embauche un serveur à 2 500 € » : ce qu'il faut vendre en plus pour le payer.
    .replace(
      /^(?:et )?(?:si )?(?:j |je |on |nous )?(?:embauche\w*|recrute\w*|prends?) (?:quelqu un|(?:une? |\d )?(?:serveu\w*|cuisinier\w*|commis|plongeur|barman|runner|manager|apprenti\w*|extra|salariee?|employee?|personne)) (?:\w+ ){0,3}?a (\d{3,5})(?: ?(?:€|euros?))?(?: net| brut)?(?: par mois)?(?: (?:ca (?:donne|fait|change) quoi|ca (?:me |nous )?coute combien|combien (?:il faut|je dois) .*))?$/,
      "combien de ventes pour payer un salarie a $1 euros",
    )
    // « À quelle date mon seuil est atteint » : le seuil, et non l'objectif de vente.
    .replace(
      /^(?:quand|quel jour|a quelle date) (?:est ce que )?(?:mon |le )?seuil (?:de rentabilite )?(?:est|sera|a ete) (?:t il )?atteint/,
      "seuil de rentabilite",
    )
    // « Quel est mon meilleur dessert » : les desserts les plus vendus, et non le meilleur service (CA15-26).
    .replace(
      /^(?:quel(?:le)?s? (?:est |sont |a ete |etait )?)?(?:mon |ma |mes |le |la |les |notre |nos )?(meilleur|pire)e?s? (desserts?|entrees?|vins?|boissons?|bieres?|cocktails?|cafes?|pizzas?|burgers?|viandes?|poissons?|fromages?|menus?|formules?)(?= |$)/,
      (_, m: string, f: string) => `${f} ${m === "pire" ? "le moins vendu" : "le plus vendu"}`,
    )
    // « Quel est mon jour le plus rentable » : le résultat de chaque jour, et non ses ventes.
    .replace(
      /^(?:quel (?:est )?(?:mon |le )?jour(?: de la semaine)? (?:est )?(?:le |la )?|(?:le |mon )?jour (?:de la semaine )?(?:est )?le )(plus|moins) rentable(?= |$)/,
      "quel jour je gagne le $1 d argent",
    )
    // « Il me reste combien si je paie tout » : la banque une fois les sorties prévues payées.
    .replace(
      /^(?:combien il me reste(?:ra|rait)?|il me reste(?:ra|rait)? combien) si je paie tout(?: le monde)?$/,
      "combien il me restera en banque",
    )
    // « Combien de salariés embauchés cette année » : les arrivées.
    .replace(/(?<= |^)(?:salaries?|employes?|personnes?) (?=(?:embauchee?s|recrutee?s)(?= |$))/, "")
    // « Heures prévues samedi » : celles du planning, et non le coût du personnel.
    .replace(
      /^(?:combien d |les |nombre d )?heures? (?:prevues?|planifiees?)(?: au planning)? (?=\w)/,
      "combien d heures au planning ",
    )
    .replace(/^(combien d heures au planning (?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche))$/, "$1 prochain")
    // « Combien de tomates commander » : ce qu'il en reste, avec son minimum.
    .replace(
      /^(?:combien|quelle quantite) (?:de |d )([a-z]{4,}(?: [a-z]{4,})?) (?:je dois |il faut |faut il |dois je |a )?(?:commander|racheter|recommander)$/,
      "il me reste combien de $1",
    )
    .replace(
      /^((?:le |la |les |mon |mes )?(?:ca|ventes?|chiffres?(?: d affaires)?)) (?=(?:pizzas?|desserts?|entrees?|plats?|burgers?|cocktails?|vins?|bieres?|cuisine|menus?|salades?|pates|glaces?|softs?|sodas?|viandes?|poissons?|terrasse|salle|comptoir|bar|etage|jardin|patio|rooftop)(?= |$))/,
      "$1 des ",
    )
    // « Factures metro novembre » : celles d'un fournisseur, et non les factures à payer.
    .replace(
      /^((?:les |mes )?(?:factures?|achats)) (?!impaye|paye|fourniss|recue|valid|achat|en |a |de |du |chez |par |semaine|mois|moyen|viande|boisson|alcool|legume|poisson|nourriture)([a-z]{4,}) (?:en |de |d )?((?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?: 20\d\d)?)$/,
      (tout, quoi: string, qui: string, quand: string) =>
        /^(?:janvier|fevrier|mars|avril|juin|juillet|aout|septembre|octobre|novembre|decembre)$/.test(qui)
          ? tout
          : `${quoi} chez ${qui} en ${quand}`,
    )
    .replace(
      /^((?:les |mes )?(?:factures?|achats?)) (?=(?:metro|transgourmet|promocash|sysco|pomona|davigel|episaveurs|terreazur|passionfroid)(?= |$))/,
      "$1 chez ",
    )
    // « CA des lundis de novembre », « combien je fais le lundi » : ces jours-là, et non tout le mois ni le dernier lundi.
    .replace(
      /^(?:le |mon |les |mes )?(?:ca|chiffre(?: d affaires)?|ventes) (?:des|les|du|le|de tous les|tous les) (lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|week end)s? (?=(?:de |d |en |au mois |cette annee|l an|depuis |ce mois|le mois))(?!(?:de |d )?(?:la semaine|cette semaine|avant|apres))/,
      "ca moyen des $1s ",
    )
    .replace(
      /^(?:le |mon )?(?:ca|chiffre(?: d affaires)?|ventes) (?:des|tous les|de tous les) (lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|week end)s$/,
      "ca moyen des $1s",
    )
    // « Ticket moyen du samedi en novembre » : ces samedis-là.
    .replace(
      /^(?:le |mon |les |mes |combien de |nombre de )?(ticket moyen|panier moyen|couverts|clients) (?:des|les|du|le|de tous les|tous les) (lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|week end)s? (?=(?:de |d |en |au mois |cette annee|l an|depuis |ce mois|le mois))(?!(?:de |d )?(?:la semaine|cette semaine|avant|apres))/,
      "$1 moyen des $2s ",
    )
    .replace(/^(ticket|panier) moyen moyen /, "$1 moyen ")
    .replace(
      /^combien (?:je|on) (?:fais|fait|vends|vend) (?:le|les) (lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|week end)s?$/,
      "ca moyen le $1",
    )
    .replace(
      /^(?:la )?(?:part|repartition) (?:de |du ca de )?(?:chaque|chacun des|mes|des) (?:restaurants?|etablissements?|adresses?)(?: dans le (?:ca|chiffre|total))?/,
      "ca par restaurant",
    )
    // « Achats boisson nov » : ce rayon seul, et non tous les achats.
    .replace(
      /^((?:les |mes )?(?:factures?|achats?)) (?=(?:viandes?|boissons?|alcools?|legumes?|fruits?|poissons?|vins?|bieres?|epicerie|cremerie|surgeles?)(?= |$))/,
      "$1 de ",
    )
    // « Salaire Camille » : la même question que « salaire de Camille ».
    .replace(/^(?:le )?(salaire|fiche de paie|paie) ([a-z]{3,})$/, (tout, quoi: string, qui: string) =>
      MOTS_DE_PERIODE.has(qui) ||
      /^(?:moyens?|brut|net|charge|minimum|maximum|mini|maxi|total|patron|gerant|equipe|horaire)$/.test(qui)
        ? tout
        : `${quoi} de ${qui}`,
    )
    // « De plus que l'an dernier en novembre » : novembre face au même mois un an avant, et non ce mois-ci.
    .replace(
      /(?<= |^)(?:que|qu) (l an dernier|l annee derniere|l an passe|l annee passee) ((?:en|depuis) [a-z]+(?: 20\d\d)?)$/,
      "$2 par rapport a $1",
    )
    .replace(
      /^(?:une? |la |les )?(?:projections?|previsions?|estimations?) (?:de |a |pour |jusqu a )?(?:la )?fin (?:de l |d )annee$/,
      "prevision du ca de cette annee",
    )
    .replace(
      /(?<= |^)si (?:je |on |nous )?perd(?:s|ons)? (\d{1,5} (?:couverts?|clients?))(?= |$)/,
      "si j ai $1 de moins",
    )
    // « Mon effectif », « qui est en CDI », « mes extras » : l'équipe, et non un planning ni des documents.
    .replace(
      /^(?:l |mon |notre |quel est (?:mon |l |notre ))?effectif(?: total| actuel| aujourd hui)?(?: (en (?:cuisine|salle)))?$/,
      (_tout, equipe: string | undefined) => `combien de salaries ${equipe ?? "j ai"}`,
    )
    .replace(
      /^(?:(?:qui|quel(?:le)?s? (?:salarie|employe|personne|serveur|cuisinier)e?s?) (?:est|sont) (?:en |a |mes |les |nos |un )?|(?:mes|les|nos) (?:salaries en |employes en )?)(cdi|cdd|apprenti|alternan|stag|extra|temps partiel|temps plein)[a-z]*$/,
      (_tout, contrat: string) =>
        contrat.startsWith("temps")
          ? `combien de ${contrat} j ai`
          : `liste des ${{ apprenti: "apprentis", alternan: "apprentis", stag: "stagiaires", extra: "extras" }[contrat] ?? contrat}`,
    )
    .replace(/^(?:j ai|on a|nous avons) besoin d (?:un |une )?(?:extra|renfort)s?(?= |$)/, "faut il un extra")
    // « Il me manque quelqu'un demain ? » : le planning face aux ventes prévues, et non la liste de ceux qui viennent.
    .replace(
      /^(?:est ce qu |est ce que )?(?:il (?:me |nous )?manque|je manque de|on manque de) (?:t il )?(?:quelqu un|du monde|du personnel|des gens|une personne|personnel)(?= |$)(?! pour)/,
      "assez de monde au planning",
    )
    .replace(
      /^(?:qui (?:est|a|fait)|combien (?:de (?:salaries?|personnes?) )?(?:sont )?|(?:quels? |combien de |les |mes )?(?:salaries?|personnes?)?) ?(?:sont |ont )?(?:un |en |au |aux |a )?(?:contrats? (?:de |a |d )?)?(\d{2}(?:,\d+)?) ?h(?:eures?)?(?: (?:au|par|de) contrat)?$/,
      "combien de salaries a $1 heures au contrat",
    )
    .replace(
      /^(?:mon |mes |le |les |quel est (?:mon |le ))?(?:food cost|couts? (?:de )?matieres?) (?:par|de chaque|pour chaque) (?:plat|produit|recette)s?(?= |$)/,
      "rentabilite de mes plats",
    )
    .replace(
      /^((?:quel |mon |le )?(?:ca|chiffre(?: d affaires)?)) (?:en )?(?:moyen(?:ne)? )?(?:par|de l) heure(?= |$)(?! travaill)/,
      "ventes par heure",
    )
    .replace(/^(?:mes |les )?(charges|depenses) (?:(?:qui sont |sont )?en hausse)(?= |$)/, "$1 qui augmentent")
    .replace(/(?<= |^)plus (?:grosse|grande) table (?:reservee?|de reservation)(?= |$)/, "plus grosse reservation")
    .replace(/(jours?(?: \w+){0,5} (?:plus|moins) de monde) en salle(?= |$)/, "$1")
    .replace(
      /^combien (?:de |d )(?:personnes?|clients?|tables?|gens) (?:\w+ )?(?:ont |a )?annulee?s?(?= |$)/,
      "combien de reservations annulees",
    )
    // « Quel frigo déconne ? » : les degrés relevés disent lequel.
    .replace(
      /^(?:quels?|un|mon|le|les|mes|j ai un) (?:frigos?|congelateurs?|chambres? froides?) (?:qui |ne )?(?:\w+ )?(?:hors (?:norme|limite|temperature)s?|trop chauds?|deconne(?:nt)?|bugg?u?e?(?:nt)?|chauffe(?:nt)?|refroidit? pas|a un probleme|ont un probleme)$/,
      "temperatures des frigos",
    )
    .replace(
      /^quand (?:est ce que |est ce qu )?(?:je |on |il )?(?:dois|doit|faut)(?: je| on| t on| il)? (?:payer|regler|verser|declarer) (?:la |ma )?tva$/,
      "date de la prochaine tva",
    )
    .replace(
      /^comment (?:\w+ ){0,2}(?:faire|gagner|vendre) (?:\w+ )?\d+ ?(?:%|pour cent) de plus(?: .*)?$/,
      "comment augmenter mon ca",
    )
    // « Est-ce que j'ai payé METRO ? » : ses factures qui restent à payer.
    .replace(
      /^(?:est ce que |est ce qu )?(?:j ai|ai je|on a|a t on)(?: bien| deja)* (?:paye|regle) (?:bien |deja )?(?:la |le |les |l )?(?!(?:la|le|les|l|mes|mon|ma|tous?|toutes?|trop|combien|plus|moins|assez|un|une|du|des|de|pour|en|cher|ce|cette|quoi|hier)(?= |$)|(?:salaires?|salariee?s?|paies?|equipe|employes?|urssaf|tva|impots?|cotisations?|charges?|taxes?|factures?|fournisseurs?|loyers?|electricite|eau|gaz|energie|edf|engie|assurances?|telephone|internet|comptable|credits?|emprunts?|prets?)(?= |$))([a-z]{3,}(?: [a-z]{3,}){0,2})$/,
      "factures a payer chez $1",
    )
    .replace(
      /^(?:est ce que |est ce qu )?(?:j ai|ai je|on a|a t on)(?: bien| deja)* (?:paye|regle) (?:bien |deja )?(?:tou(?:s|tes) )?(?:les |mes |nos )(?:fournisseurs|factures)(?: fournisseurs| d achat)?$/,
      "factures a payer",
    )
    .replace(
      /^(?:a partir de |depuis )?(?:quand|quel(?:le)? (?:jour|date|moment))(?: du mois| dans le mois)? (?:est ce que |est ce qu )?(?:je |on |nous )?(?:suis|est|sommes|deviens|devient|serai) (?:je |on )?rentables?(?= |$)/,
      "seuil de rentabilite",
    )
    .replace(
      /^(?:combien |que )?(?:j ai |on a |ai je |ca m a |m ont )?(?:perdu|coute|coutent)(?: \w+){0,2} (?:avec |a cause de |a cause des |en |sur |par )?(?:les |des |mes |nos )?(offerts|remises|reductions|ristournes)(?= |$)/,
      "remises et offerts",
    )
    .replace(
      /^(?:(?:quel|c est quoi) (?:est )?)?(?:mon |le |notre )?(?:plus (?:gros|grand) )?(?:poste|budget) (?:de |d )?(?:depenses?|charges?|couts?) (?:le plus (?:gros|important|eleve) )?(?=(?:hors|sans|sauf|en dehors) |$)/,
      "mes plus grosses charges ",
    )
    .replace(
      /^(?:sur |dans )(?:quoi|quel sujet|quels sujets) (?:est ce que |est ce qu )?(?:je |on |nous )?(?:dois |doit |devons |devrais |faut )?(?:je |on |il )?(?:me |se |nous )?(?:concentre\w*|focalise\w*|mobilise\w*)/,
      "mes priorites",
    )
    .replace(
      /^(?:(?:mes |les |total des |combien de )?(?:charges|depenses|frais))(?= (?:hors|sans|sauf) (?:les |mes |des )?(?:salaires?|personnel|masse salariale)(?= |$))/,
      "mes plus grosses charges",
    )
    .replace(
      /^(?:les |mes |nos |quelles sont (?:les |mes )?)?(meilleures|pires|moins bonnes) ventes(?= |$)(?! (?:par|du restaurant|de l annee)(?= |$))(?!.*(?:jours?|semaines?|services?|heures?))/,
      (_, x: string) => `produits les ${x === "meilleures" ? "plus" : "moins"} vendus`,
    )
    .replace(
      /^(?:et )?(?:quelle|quelles|quel|quels) (?:charges?|depenses?|frais|couts?) (?:\w+ )?(?:a |ont |me |m a )*(?:le |la |les )?(?:plus )?(?:pese|pesent|coute|coutent)(?: le plus| lourd)?(?= |$)/,
      "mes plus grosses charges",
    )
    .replace(
      /^(?:est ce que |est ce qu )?(?:(?:tous |tout )?(?:mes|les|nos) (?:salaries|employes|equipiers)|toute l equipe|tout le monde) (?:ont|a|ont ils|a t il) (?:bien |tous |tout )?(?:un |leur |son )?contrats?(?: de travail)?(?: a jour| signes?)?$/,
      "qui n a pas de contrat",
    )
    .replace(
      /^(?:ou|chez qui) (?:est ce que |est ce qu )?(?:je |on )?(?:peux |peut )?(?:acheter?|commander?|trouver?|payer?) (?:du |de la |de l |des |le |la |les |l )?([a-z]{3,}(?: [a-z]{3,})?) (?:au |a |le )?(?:moins cher|meilleur prix)$/,
      "prix du $1",
    )
    .replace(
      /^(?:j ai |il y a |on a |il reste )?(?:combien|quelle somme) (?:d argent )?(?:j ai |il y a |on a |il reste |y a t il )?(?:d argent )?(?:en|dans la|dans ma) caisse$|^(?:j ai|il y a|on a) combien (?:en|dans la|dans ma) caisse$/,
      "especes en caisse",
    )
    .replace(
      /^(?:quel est |combien coute |combien me coute |c est quoi )?(?:le |un |une |mon )?(?:cout |prix )?(?:d |de )?(?:une |un )?(?:heure )?(?:d |de )?(?:un |une |mon |mes |l )?(?:serveuse|serveur|cuisinier|cuisiniere|salarie|employe|equipier|equipe|personnel)s? (?:par heure|de l heure|a l heure)$/,
      "cout horaire moyen de l equipe",
    )
    // « J'aimerais bien connaître la marge » : la politesse n'est pas un mot de la question.
    .replace(
      /^(?:euh |ok |alors |bon |ben |la )*(?:j aimerais|je souhaite|je souhaiterais|j ai besoin de|j aurais besoin de) (?:bien )?(?:savoir|connaitre|avoir|voir)(?= )/,
      "je voudrais savoir",
    )
    .replace(
      /^quel (?:est|etait|a ete) (?:mon |le )?(?:plus (?:mauvais|faible)|pire|moins bon) mois(?: de vente)?(?= |$)(?!.*(?:pour|en terme))/,
      "ventes par mois",
    )
    .replace(
      /^quel est (?:le |mon )?(plat|dessert|produit) (?:le |qui est le )(plus|moins) rentable(?= |$)/,
      "quel $1 est le $2 rentable",
    )
    .replace(
      /^(?:est ce que |est ce qu )?(?:je |on |nous )?(?:perds?|perdons|gagnes?|gagnons) (?:de l )?argent (?:quand j ouvre )?le (lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)$/,
      "ca vaut le coup d ouvrir le $1",
    )
    .replace(
      /^combien (?:je |on |nous |est ce que je |est ce qu on )(?:gagne|gagnons|me fais|se fait|margent?) (?:sur|avec|par) (?:un |une |le |la |les |chaque |mon |ma )(?=[a-z]{3,}(?: [a-z]+){0,2}$)(?!mois|jour|semaine|an$|annee|couvert|client|service|salarie|heure|midi|soir)/,
      "marge du ",
    )
    .replace(
      /^(?:j ai|on a|nous avons) jete combien de (?:marchandises?|nourriture|produits?)(?= |$)|^combien de (?:marchandises?|nourriture) (?:j ai|on a|nous avons) jetee?s?(?= |$)/,
      "gaspillage",
    )
    .replace(
      /^(?:quel|quels|chez quel) (?:est le )?fournisseurs? (?:est |vend |qui est )?(?:le |la |les )?(?:plus|moins) chere?s? (?:pour|sur|en) (?:le |la |les |l |du |de la )?(?=[a-z]{3,}$)/,
      "prix du ",
    )
    // « Ma masse salariale mois par mois » : sur un an, quand aucune période n'est dite.
    .replace(
      /^((?:ma |mon |le |la |mes |les )?(?:masse salariale|cout matieres?|marge(?: brute)?|ticket moyen|couverts) (?:mois par mois|par mois|de chaque mois))$/,
      "$1 sur les 12 derniers mois",
    )
    .replace(
      /^qui (?:a |ont )?annulee? (?:sa |leur |une |la |des )?(?:reservations?|tables?)(?= |$)/,
      "reservations annulees",
    )
    .replace(
      /^(?:combien (?:de |d ))?(?:gros )?(?:groupes?|grandes? tables?)(?: (?:reservee?s?|prevue?s?|attendue?s?))?(?= (?:cette|ce|aujourd|demain|la semaine|samedi|dimanche|vendredi|en |lundi|mardi|mercredi|jeudi))/,
      "grandes tables reservees",
    )
    .replace(
      /^si (?:mon |le |la |mes |les )?(?:loyer|assurance|energie|electricite|gaz|charges|credit|emprunt) (?:augmente|augmentent|monte|montent)(?:nt)? (?:de )?(\d+(?:,\d+)?) ?(?:€|euros?)(?: .*)?$/,
      "combien de ca pour financer une depense de $1 euros",
    )
    .replace(/^qui (?:a |s est )?(?:fait|occupe) (?:du |le )?menage(?= |$)/, "qui a fait le nettoyage haccp")
    .replace(
      /^(?:un |une |des |les |quels? )?(?:nouveaux? )?contrats? a (?:faire|rediger|preparer)$/,
      "qui n a pas de contrat",
    )
    .replace(
      /^comment (?:\w+ ){0,3}(?:calculer?|calcules|fixer?|fixes) (?:le |mon |un |mes |les |des )?(?:bon )?prix de vente(?= |$).*$/,
      "c est quoi le coefficient multiplicateur",
    )
    // « Combien il me reste à dépenser en achats » : le budget d'achats, et non le résultat.
    .replace(
      /^combien (?:(?:il |ca )?(?:me |nous )?reste(?: t il)?|(?:j ai|on a|ai je)) (?:encore )?(?:a|pour) (?:depenser|acheter|commander)(?: (?:en|pour|d|de|des|les|mes))?(?: (?:achats|marchandises|nourriture|courses))?(?= |$)/,
      "budget achats",
    )
    // « Factures en retard de chez Metro » : ce qui reste à lui payer. « De novembre » est une date.
    .replace(
      /^(?:quelles? (?:sont )?)?(?:les |mes |la )?factures? (?:en retard|impayees?|a payer) (?:de chez|chez|de|du) (?!(?:la |ce|cette|l |plus|moins|\d|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre|mois|jour|semaine))(?=\w{3,})/,
      "factures a payer chez ",
    )
    // « Dépenses prévues », « combien je vais payer la semaine prochaine » : ce qui sortira de la banque.
    .replace(
      /^(?:quelles? (?:sont )?)?(?:les |mes |des )?(?:(?:depenses?|paiements?|decaissements?) (?:prevue?s?|a venir)|sorties? (?:d argent |de tresorerie |bancaires? )?(?:prevues?|a venir)|prochaine?s? (?:depenses?|paiements?|decaissements?|sorties?(?: d argent)?))(?= |$)/,
      "l argent qui sortira",
    )
    .replace(
      /^(?:combien (?:d argent )?(?:je |on |nous )(?:vais|va|allons) (?:payer|debourser|decaisser|sortir|depenser)|(?:qu est ce qui|combien|ce qui|quoi) (?:va|doit) (?:etre (?:preleve|debite)|sortir)(?: (?:du|de la|sur le) (?:compte|banque))?) (?=(?:demain|la semaine prochaine|le mois prochain|cette semaine|ce mois|d ici|en \w+))/,
      "l argent qui sortira ",
    )
    // « Combien d'argent est sorti la semaine dernière » : les mouvements de la banque, et non le CA.
    .replace(
      /^combien (?:d argent |de sous )?(?:est |a )?(?:sorti|parti)(?: (?:du compte|de la banque|en banque))?(?= |$)/,
      "sorties d argent",
    )
    // « Combien de CDI et de CDD ? » : l'effectif, contrat par contrat.
    .replace(
      /^combien (?:j ai |on a )?(?:de |d )(?:cdi|cdd) (?:et|ou) (?:de |d )?(?:cdi|cdd)$/,
      "combien de salaries j ai",
    )
    // « Quel mois je paie la TVA ? » : l'échéance, et non le meilleur mois de vente.
    .replace(
      /^quels? (?:mois|jours?) (?:est ce que )?(?:je |on |nous )?(?:dois |doit |devons )?(?:paie|paye|payer|payons|declare|declarer) (?:la |ma )?tva$/,
      "quand payer la tva",
    )
    // « Le creux de la semaine », « CA par tranche horaire », « faut-il ouvrir l'après-midi ? ».
    .replace(
      /^(?:quel est )?(?:mon |le |notre )?(?:jour (?:le plus )?)?creux de (?:la |ma )semaine$/,
      "quel jour je vends le moins",
    )
    .replace(/(?<= |^)par (?:tranches?|creneaux?|plages?) horaires?(?= |$)/, "par heure")
    .replace(
      /^(?:faut il|est ce qu il faut|je dois|dois je|ca vaut le coup d|est ce que je dois) (?:ouvrir|rester ouvert) l apres midi$/,
      "ventes entre 14h et 18h",
    )
    .replace(
      /^(?:quel fournisseur|qui) (?:me |nous )?(?:vend|fait|propose) (?:le |la |les |du |de la |des )(\w+(?: (?!le |au |moins |meilleur )\w+)?) (?:le |au )?(?:moins cher|meilleur prix)$/,
      "prix du $1",
    )
    // « Pannes en cours », « pannes » : le matériel, et non le CA de la période en cours.
    .replace(
      /^(?:les |mes |des )?pannes?(?: (?:en cours|actuelles?|du moment|ouvertes?|non resolues?|a traiter))?$/,
      "materiel en panne",
    )
    // « Entretien de la clim » : ce qui est prévu dans Pannes et entretien.
    .replace(
      /^(?:(?:quand (?:est|a lieu) )?(?:le |la )?(?:prochaine?|dernier|derniere) )?(?:entretien|revision|maintenance) (?:de la |des |du |de l )(?:clim|climatisation|chaudiere|ascenseur|chambre froide|four|lave vaisselle|frigos?|machine a \w+)$/,
      "entretiens a prevoir",
    )
    // « Quel restaurant a le ticket moyen le plus bas », « quel restaurant reçoit le plus de monde ».
    .replace(
      /^quel(?:le)? (?:restaurant|etablissement|site|adresse) (?:a |fait )(?:eu )?(?:le |la )?(?:(?:meilleur|plus (?:gros|grand|haut|petit|bas|faible)) )?(ticket|panier) moyen(?: le plus (?:gros|grand|haut|eleve|petit|bas|faible))?(?= |$)/,
      "$1 moyen par restaurant",
    )
    .replace(
      /^quel(?:le)? (?:restaurant|etablissement|site|adresse) (?:a |fait |recoit |accueille )(?:eu |recu |accueilli )?(?:le |la )?(?:plus|moins) (?:de |d )(?:monde|clients?|couverts?|affluence)(?= |$)/,
      "couverts par restaurant",
    )
    // « Il reste combien samedi ? » : le résultat du jour, et non le stock.
    .replace(
      /^(?:il |ca )(?:me |nous )?(?:reste|laisse) combien (?=(?:hier|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|ce mois|cette semaine|le mois|la semaine|en \w+)(?= |$))/,
      "resultat ",
    )
    // « Évolution du ticket moyen » : mois par mois, et non le seul mois en cours.
    .replace(
      /^(?:quelle est )?(?:l |la )?(?:evolution|courbe|progression) (?:de |du |des |de la |de ma |de mes |de mon )(ticket moyen|masse salariale|couverts|marge|charges)$/,
      "$1 mois par mois sur les 12 derniers mois",
    )
    .replace(
      /^(?:quelle est )?(?:l |la )?(?:evolution|courbe|progression) (?:de |du |des |de la |de ma |de mes |de mon )(couverts|charges) sur (?:les )?(\d{1,2}) (?:derniers )?mois$/,
      "$1 mois par mois sur les $2 derniers mois",
    )
    .replace(
      /^quelles? (?:categories?|familles?) (?:se |s )?(?:vend|marche|rapporte)(?:ent)?(?= |$).*$/,
      "ventes par categorie",
    )
    .replace(/^(combien de jours) de fermeture(?= |$)/, "$1 ferme")
    .replace(
      /^(?:est ce qu |est ce que )?(?:on|je|nous) (?:a|ai|avons) progresse depuis (?=\w)/,
      "ventes par mois depuis ",
    )
    .replace(
      /^(?:quels? (?:sont |ont ete )?)?(?:les |mes |nos )?(?:\d{1,2} )?(meilleurs|pires) jours (?:de |d |en )(?=(?:janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre|decembre)(?: \d{4})?$)/,
      (_, m: string) => `${m === "pires" ? "pire" : "meilleure"} journee de `,
    )
    .replace(
      /^combien (?:me |nous )?rapporte le (lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)$/,
      "ca vaut le coup d ouvrir le $1",
    )
    .replace(
      /^(?:mon |le |quel (?:est |serait )?(?:mon |le )?)?(?:resultat|benefice) si (?:je |on |nous )?(?:ferme|fermais|fermait|fermons) (?=le )/,
      "combien je perds si je ferme ",
    )
    .replace(
      /^(?:combien (?:d |de )?heures (?:de |en )?(?:moins|trop) )(?:\w+ ){0,3}(?:au |le )?repere$/,
      "ma masse salariale",
    )
    .replace(
      /^(?:(?:mon |un )?objectif (?:de |d )?|viser |avoir )?(?:ma |mon |une |un |la |le )?(masse salariale|personnel|food cost|cout matieres?) (?:a |de |sous |inferieure? a |en dessous de |sous les )(\d{1,2}(?:,\d+)?) ?%(?: du ca)?$/,
      (_, x: string, n: string) => `${/food|cout/.test(x) ? "achats" : "masse salariale"} pour rester a ${n} %`,
    )
    // « Combien j'ai en banque ce matin » : le solde connu, et non les ventes du matin.
    .replace(
      /^(.*(?<= |^)(?:banque|tresorerie|solde|sur (?:le|mon) compte)) (?:de )?(?:ce|du) (?:matin|midi|soir)$/,
      "$1",
    )
    .replace(
      /^(?:combien )?(?:me |ca me |ca )?coute(?:nt)? (?:un|une|le|les) ((?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche))s? (?:en |de )(?:personnel|salaires?|equipe|masse salariale)$/,
      "cout du personnel le $1",
    )
    .replace(
      /^(?:quel(?:le)? (?:est )?)?(?:le |mon |la )?(meilleure?|plus faible|pire|plus calme) (?:creneau|service) (?:du |le |de )(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)$/,
      "$1 service par service le $2",
    )
    .replace(
      /^quel service (?:marche|fonctionne|vend|tourne|rapporte) (?:le (mieux|plus|moins(?: bien)?))(?= |$)/,
      "ventes par service $1",
    )
    .replace(
      /^(si (?:je |on |nous )?(?:baisse|baissais|reduis|diminue|gagne)(?:s|ns)? )(?:mes |les |mon |le )?(?:achats?|marchandises?|cout d achat)(?= (?:de |d )?\d+(?:,\d+)? points?)/,
      "$1mon cout matiere",
    )
    // « Face à la même semaine l'an dernier » : la comparaison à un an, sur les mêmes jours.
    .replace(
      /(?<= |^)(?:face a|contre|par rapport a|compare a) (?:la |le |aux? )?memes? (?:semaine|mois|periode|jours?|date) (?:de |d |il y a )?(?:l )?(?:an dernier|annee derniere|an passe|annee passee|un an)(?= |$)/,
      "par rapport a l an dernier",
    )
    .replace(
      /^(?:est ce que |est ce qu )?(?:on|je|nous) (?:fait|fais|faisons|a|ai) (plus|moins) de couverts (?=que |qu )/,
      "couverts $1 ",
    )
    .replace(
      /^(?:est ce que )?(?:je|on) (?:gagne|gagnais) (?:de l argent )?(?:plus|moins|mieux)(?: d argent)? (?:que|qu) /,
      "resultat par rapport a ",
    )
    .replace(
      /^combien (?:me )?(?:rapporte|fait gagner) une heure (?:de travail|travaillee|de salarie)$/,
      "ca par heure travaillee",
    )
    .replace(
      /^((?:le |la )?(?:\w+ )?(?:samedi|dimanche|lundi|mardi|mercredi|jeudi|vendredi)(?: dernier)?) (?:contre|par rapport a) /,
      "ca de $1 par rapport a ",
    )
    // « Burgers vendus le midi » : ce produit-là, et non le classement de tous.
    .replace(
      /^(?:les |mes |des )?(?!(?:plus|moins|mieux|produits?|plats?|articles?|boissons|couverts|tickets?|menus?|formules?|ventes?|quoi|bien|jamais|pas|non|top|meilleure?s?|pires?|tout|tous|ont|est|sont|a|total)(?= |$))([a-z]{4,}s) vendue?s(?= |$)/,
      "combien de $1 vendus",
    )
    // « Est-ce que mon CA baisse depuis l'été ? » : mois par mois, et non le total depuis cette date.
    .replace(
      /^(?:est ce que |est ce qu )?(?:mon |mes |le |les |notre |nos )?(?:ca|chiffre(?: d affaires)?|ventes) (?:est |sont |il |elles |a |ont )?(?:en )?(?:baisse|baissent|monte|montent|augmente|augmentent|diminue|diminuent|recule|reculent|progresse|progressent|stagne|stagnent|chute|chutent|hausse) depuis (?=(?:l |le )?(?:ete|hiver|automne|printemps|janvier|fevrier|mars|avril|mai|juin|juillet|aout|septembre|octobre|novembre))/,
      "ventes par mois depuis ",
    )
    .replace(
      /^(?:est ce que |est ce qu )?(?:je |on |nous )?(?:peux|peut|puis|pouvons)(?: je| on| nous)? (?:embaucher|recruter|prendre) ((?:\w+ ){0,5}?)(?:a |paye |payee )(\d{4})(?: net| brut)?(?: par mois)?$/,
      "combien de ca pour financer un salaire de $2 euros",
    )
    .replace(
      /^combien (?:me |ca |va me )?(?:coute|couterait|coutera) (?:l embauche (?:d |de )?|d embaucher |de recruter )(?:\w+ ){0,4}?a (\d{4})(?: ?(?:€|euros?))?(?: net| brut)?(?: par mois)?$/,
      "combien de ca pour financer un salaire de $1 euros",
    )
    // « Est-ce que je peux embaucher à 2 000 € ? » : ce qu'il faudrait vendre en plus.
    .replace(
      /^(?:est ce que |est ce qu )?(?:je |on |nous )?(?:peux|peut|puis|pouvons)(?: je| on| nous)? (?:embaucher|recruter|me payer|prendre) (?:\w+ ){0,5}?(?:a |paye |payee )?(\d{3,5}) ?(?:€|euros?)(?: .*)?$/,
      "combien de ca pour financer un salaire de $1 euros",
    )
    .replace(
      /^(?:est ce que |est ce qu )?(?:je |on )(?:paie|paye|achete) trop cher (?:le |la |les |l |mon |ma |mes )/,
      "prix du ",
    )
    .replace(
      /^(?:qui|quels? salaries?) (?:ne |n )?(?:a |ont |est |va )?(?:pas (?:du tout )?(?:travaille|bosse|venu)\w*|(?:travaille|bosse)\w* pas)(?= |$)/,
      "qui est en repos",
    )
    .replace(
      /^(?:qui|quels? salaries?) (?:a|ont) (?:encore |toujours )?des conges(?: payes)? (?:a (?:prendre|poser|solder)|en reste|restants?)$/,
      "solde de conges",
    )
    .replace(
      /^quand (?:est ce que |est ce qu )?(?:\w+ ){0,3}(?:atteint|atteins|atteindre|passe|depasse) (?:le |mon |notre )?(?:seuil(?: de rentabilite)?|point mort)(?= |$)/,
      "seuil de rentabilite",
    )
    .replace(
      /^(?:est ce que |est ce qu )?((?:mes |les )?ventes (?:de |d |des )(?:\w+ ){1,3}?)(?:baissent|augmentent|montent|diminuent|progressent|chutent)(?= |$)/,
      "$1",
    )
    .trim()
    // « Mes heures creuses en novembre » : celles des ventes, et non des heures de travail.
    .replace(
      /^(?:quelles? (?:sont |est )?)?(?:mes |les |mon |l |nos )?heures? creuses?(?= |$)/,
      "l heure la plus calme",
    )
    // « Combien j'ai fait à la fête des mères ? » : les ventes de ce jour.
    .replace(
      /^(?:combien (?:est ce qu |est ce que )?(?:j ai|on a|nous avons|ai je|a t on) (?:fait|vendu|encaisse) (?:a |pour |le jour de )?|(?:(?:le |mon )?ca|(?:les |mes )?ventes) (?:de |pour |a )?)(?:la )?(?=fete des )/,
      "ca ",
    )
    .replace(
      /^(?:(?:le|mon|la|ma) )?((?:frigo|congelateur|chambre froide)(?: \w+){0,2}) (?:est |fait )?a (?:combien|quelle temperature)(?: de degres)?$/,
      "temperature du $1",
    )
    .replace(
      /^(?:est ce que |est ce qu )?(?:j ai|on a|ai je|a t on) (?:bien |deja )*(?:paye|regle)e? (?:la |les |ma |mes )(?:dernieres? )?factures? (?:du |de la |de l |de |des |chez )/,
      "factures a payer chez ",
    )
    .replace(
      /^(?:quels? |les |des |il y a des |combien de )?(?:shifts?|postes?|creneaux?|services?) (?:\w+ ){0,3}(?:pas|non|a) (?:pourvus?|pourvoir|couverts|remplis?)(?= |$)/,
      "assez de monde au planning",
    )
    .replace(
      /^(?:qu est ce qu |qu est ce que |que |quoi |qu )?(?:(?:il |on |je |reste t il |il reste )*(?:faut|doit|dois|reste|a) (?:il |on |je )?(?:a |encore )*)?(?:nettoyer|nettoyages? a faire)(?= |$)/,
      "nettoyages a faire haccp",
    )
    .replace(
      /^pourquoi (?:je (?:ne |n )?(?:vois|ai) pas|on (?:ne |n )?(?:voit|a) pas|il (?:n )?y a pas|j ai pas|je n ai pas) (?:encore )?(?:de |d |mes |les |le |mon )?(?:ventes?|ca|chiffres?)(?= |$).*$/,
      "ma caisse est elle connectee",
    )
    .replace(
      /^(?:quels? |les |mes )?(plats?|produits?|desserts?|entrees?|boissons?|vins?) (?:qui )?(?:ne |n )?se vend(?:ent)? jamais(?= |$)/,
      "$1 les moins vendus",
    )
    .replace(
      /^(?:est ce qu |est ce que )?(?:y a t il|il y a|j ai|ai je|on a|a t on) assez de (?:serveu\w*|cuisini\w*|monde|personnel|gens|salaries|personnes|bras)(?= |$)/,
      "assez de monde au planning",
    )
    .replace(
      /^(?:qu est ce qui|c est quoi qui|quoi) (?:me |nous )?coute le plus(?: cher)?(?= |$)(?! (?:en|chez|dans) )/,
      "ma plus grosse charge",
    )
    .replace(
      /(?<= |^)salaires? moyens?(?: (?:de|dans|pour) (?:l |mon |notre |toute l )?equipe)?(?= |$)(?! (?:de|d|en france|du secteur))/,
      "cout moyen d un salarie",
    )
    .replace(
      /^(?:est ce que |est ce qu )?(?:je |on )?(?:peux|peut|puis|ai le droit|a le droit)(?: je| on)? (?:de )?faire (?:travailler|bosser) (?:\w+ ){1,3}\d{1,2} ?h(?:eures?)?(?: (?:par|dans la|en une) (?:jour|journee))?$/,
      "duree de travail legale par jour",
    )
    .replace(
      /^(?:est ce que |est ce qu )?(?:mon |ma |mes |le |la |l )?(assurances?|bail|licences?|permis|kbis|contrat d entretien) (?:est|sont)(?: il| elle)? (?:encore |toujours |bien )*(?:valables?|valides?|perimee?s?|expiree?s?)$/,
      "quand expire mon $1",
    )
    .replace(/(?<= |^)en fermant(?= |$)/, "si je ferme")
    .replace(/^qui (?:est la|travaille ici) depuis (?:quand|combien de temps)$/, "anciennete de l equipe")
    .replace(/^(?:les |mes )([a-z]+s(?: [a-z]+s)?) (?:me |nous )?rapportent combien(?= |$)/, "ventes de $1")
    // « Qui fait trop d'heures ? » : les alertes du planning, et non le coût du personnel.
    .replace(/^qui (?:fait|a|a fait|travaille) trop(?: d heures)?(?= |$)/, "quelqu un fait trop d heures")
    // « Heures par semaine en novembre » : les heures faites, et non la durée légale.
    .replace(/^(?:nombre d |combien d )?heures? par semaine (?=(?:en|de|depuis|ce|cette) )/, "heures travaillees ");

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
      return `${{ ca: "ventes", couverts: "couverts", ticket: "ticket moyen", achats: "achats" }[c.mesure]} semaine par semaine`;
    case "mois":
      return "evolution des ventes";
    case "postes":
      return `evolution ${{ personnel: "de la masse salariale", matiere: "du cout matiere", marge: "de la marge" }[c.sujet]}`;
    case "sauf":
      return `ventes sans les ${jourDe(c.rangs)}s`;
    case "part_jours":
      return `part du ${jourDe(c.rangs)}`;
    case "mediane":
      return "mediane des ventes";
    case "duree":
      return `combien de temps pour faire ${ecrit(c.cible)}`;
    case "trimestres":
      return "ventes par trimestre";
    case "financer":
      return `combien de ca pour financer ${c.salaire ? "un salaire de " : ""}${ecrit(c.montant)}`;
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
    case "familles":
      return c.parClient ? "boissons par client" : c.alcool ? "part de l alcool" : "boissons contre nourriture";
    case "manque":
      return `combien il manque pour ${ecrit(c.cible)}`;
    case "unites":
      return `si je vends ${c.nombre} ${c.produit} de ${c.sens > 0 ? "plus" : "moins"}${c.par ? ` par ${c.par}` : ""}`;
    case "gain":
      return `si je fais ${ecrit(c.montant)} de ${c.sens > 0 ? "plus" : "moins"}`;
    case "reste_sur":
      return `sur ${ecrit(c.montant)} de ventes il me reste combien`;
    case "achats_par_mois":
      return "achats moyens par mois";
  }
}

const SEUL = new RegExp(
  `^(?:et )?(?:(?:pour|de|avec|a|si|je|fais|faire|atteindre|vends) )*${NOMBRE}(?: (?:de|en) (plus|moins))?$`,
);
/** « Et les samedis ? », « et les semaines ? », après une limite. */
const UNITE_SEULE = new RegExp(
  `^(?:et )?(?:combien de |pour |que )?(?:les |des )?(jours|semaines|week ?ends|mois|${NOM_DE_JOUR}s(?: et (?:les )?${NOM_DE_JOUR}s)*)$`,
);
const JOUR_SEUL =
  /^(?:et )?(?:sans |hors |sauf )?(?:le |les |du |des |de |la part du )?(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|week ?end)s?$/;
/** « Et pour 220 000 ? », « et en dessous de 5 000 ? », « et du dimanche ? » : le calcul d'avant, avec ce seul changement. */
export function suiteDuCalcul(texte: string, c: Calcul): Calcul | null {
  const seuil = suiteDeLaMesure(texte, c) ?? suiteDuSeuil(texte, c);
  if (seuil) return seuil;
  const jour = JOUR_SEUL.exec(texte)?.[1];
  if (jour && (c.genre === "sauf" || c.genre === "part_jours"))
    return calculDemande(`${c.genre === "sauf" ? "ventes sans les" : "part du"} ${jour}`, "2026-01-01", null);
  if (c.genre === "hors") {
    const quoi = /^(?:et )?(?:hors|sans|sauf) /.test(texte) ? HORS.exec(texte)?.[1] : null;
    return quoi ? { genre: "hors", quoi } : null;
  }
  if (c.genre === "rythme") {
    const quoi = /^(?:et )?(?:combien )?(?:de|d|des|les|le|la) ([a-z]{3,}(?: [a-z]{2,}){0,3})$/.exec(texte)?.[1];
    if (/^(?:et )?par (?:semaine|mois)$/.test(texte)) return { ...c, par: texte.endsWith("mois") ? "mois" : "semaine" };
    return quoi &&
      !quoi.split(" ").some((w) => MOTS_DE_PERIODE.has(w) && !/^(?:midi|soir|jour|du|de|la|le|au)$/.test(w)) &&
      !AUTRE_SUJET.test(quoi) &&
      !VENTES.test(quoi)
      ? { ...c, quoi }
      : null;
  }
  if (c.genre === "palmares") {
    if (jour && SEMAINE.includes(jour)) return { ...c, rang: SEMAINE.indexOf(jour) };
    const sens = new RegExp(`^(?:et )?(?:le |les |quel est le )?(?:(${FORT})|(${FAIBLE}))$`).exec(texte);
    return sens ? { ...c, sens: sens[1] ? "haut" : "bas" } : null;
  }
  const unite = c.genre === "limite" ? UNITE_SEULE.exec(texte)?.[1] : null;
  if (unite && c.genre === "limite")
    return limiteDemandee(`${c.derniere ? "derniers" : "combien de"} ${unite} ${phraseDeLaLimite(c)}`);
  if (c.genre === "limite" || c.genre === "tickets") {
    const borne = borneEcrite(texte);
    const autour =
      borne && texte.replace(borne.dit, "").replace(/(?<= |^)(?:et|avec|les|jours|tickets|de)(?= |$)/g, "");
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
  }
  const m = SEUL.exec(texte);
  // « Et 2025 ? » demande une année.
  if (m && !/^20[1-4]\d$/.test(m[1]!)) {
    const n = montant(m[1]!, m[2]);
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
        return { ...c, montant: n, sens: m[3] ? (m[3] === "plus" ? 1 : -1) : c.sens };
      default:
        return null;
    }
  }
  if (c.genre === "manque" && /^(?:et )?(?:ca fait combien )?par jour$/.test(texte)) return c;
  if (c.genre === "semaines") {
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
  if (c.genre === "postes" || c.genre === "mois") {
    const reste = /^(?:et )?(?:la |le |les |ma |mon |mes )?(.+)$/.exec(texte)?.[1] ?? "";
    if (/^(?:ca|ventes)$/.test(reste)) return { genre: "mois" };
    if (/^(?:masse salariale|personnel|salaires)$/.test(reste)) return { genre: "postes", sujet: "personnel" };
    if (/^(?:cout )?matieres?$/.test(reste)) return { genre: "postes", sujet: "matiere" };
    if (/^marge(?: brute)?$/.test(reste)) return { genre: "postes", sujet: "marge" };
  }
  return null;
}
